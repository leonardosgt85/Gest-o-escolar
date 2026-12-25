// Cobranças da matrícula: gera as parcelas na Kedu, acompanha a situação e confirma a 1ª parcela sozinho.
import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, cpfValido, ehData, soDigitos } from '../util.js';
import { carregar } from './documentosService.js';
import * as kedu from '../integracoes/kedu/index.js';
import * as comp from './comprovantesService.js';
import { diaUtil } from './diasUteis.js';
import * as naKedu from './keduMatriculaService.js';
import { estado, evento } from './matriculasService.js';

const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const somaDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dataBr = (iso) => iso.split('-').reverse().join('/');
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

/** Último dia para pagar com desconto. Vencimento em dia sem banco vale até o próximo dia útil. */
export function ultimoDiaDoDesconto(vencimento) {
  let d = vencimento;
  while (!diaUtil(d)) d = somaDias(d, 1);
  return d;
}
/** Quanto a parcela vale na data: com desconto até o vencimento, integral depois. */
export const valorNoDia = (c, data = hoje()) => Math.round((Number(c.valor) - (Number(c.desconto) > 0 && data <= ultimoDiaDoDesconto(c.vencimento) ? Number(c.desconto) : 0)) * 100) / 100;

/** Vencimentos mensais a partir de janeiro do ano letivo; o que já passou vai para daqui a 3 dias. */
export function vencimentos(ano, dia, quantidade, base = hoje()) {
  const minimo = somaDias(base, 3);
  return Array.from({ length: quantidade }, (_, i) => {
    const ultimo = new Date(Date.UTC(ano, i + 1, 0)); // último dia do mês (dia 31 em fevereiro vira 28)
    const v = `${ultimo.toISOString().slice(0, 8)}${String(Math.min(dia, ultimo.getUTCDate())).padStart(2, '0')}`;
    return v < minimo ? minimo : v;
  });
}

/** O contrato da Kedu tem uma data para a 1ª parcela e um dia para as demais: não cabe mês já vencido empurrado para a frente. */
export const cabeNoContrato = (lista, dia) => lista.every((v, i) => (Number(v.slice(0, 4)) - Number(lista[0].slice(0, 4))) * 12 + Number(v.slice(5, 7)) === i + 1 && (i === 0 || Number(v.slice(8)) === Math.min(dia, new Date(Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)), 0)).getUTCDate())));
/** Valor, desconto e vencimentos da matrícula, como vão para a Kedu. */
export function termosDa(m) {
  const integral = Number(m.valor_parcela || 0);
  const valor = Math.round(integral * (1 - Number(m.desconto_percentual || 0) / 100) * 100) / 100; // até o vencimento
  if (!(valor > 0)) throw new HttpError(409, 'A parcela desta matrícula está sem valor. Confira o valor da turma e o desconto no passo 2.');
  if (!m.parcelas || !m.dia_vencimento) throw new HttpError(409, 'Faltam o número de parcelas e o dia do vencimento.');
  const lista = vencimentos(m.ano, m.dia_vencimento, m.parcelas);
  return { valor: integral, liquido: valor, desconto: Math.round((integral - valor) * 100) / 100, dia: m.dia_vencimento, vencimentos: lista, cabe: cabeNoContrato(lista, m.dia_vencimento) };
}
/** O que a Kedu exige do responsável. No sandbox, só cadastro fictício. */
export function exigeCadastro(p) {
  if (!p) throw new HttpError(400, 'Defina o responsável no passo 2.');
  kedu.exigeDadosFicticios(p);
  const falta = [[cpfValido(p.cpf), 'CPF válido'], [p.email, 'e-mail'], [p.cep, 'CEP'], [p.rua, 'rua'], [p.numero, 'número'], [p.bairro, 'bairro'], [p.cidade, 'cidade'], [p.uf, 'UF']].filter(([ok]) => !ok).map(([, n]) => n);
  if (falta.length) throw new HttpError(400, `Complete o cadastro de ${p.nome} antes de gerar as cobranças. Falta: ${falta.join(', ')}.`, { falta });
}

export const planoVivo = (id, trx = db) => trx('cobranca_planos').where({ matricula_id: id }).whereNot({ status: 'cancelado' }).first();
async function exigePlano(id) {
  const p = await planoVivo(id);
  if (!p || p.status !== 'ativo') throw new HttpError(409, 'Esta matrícula ainda não tem cobranças.');
  if (p.ambiente !== kedu.ambiente()) throw new HttpError(409, `Estas cobranças foram criadas em outro ambiente da Kedu (${p.ambiente}).`);
  return p;
}
export async function exigeCobranca(id, cobrancaId) {
  const plano = await exigePlano(id);
  const c = await db('cobrancas').where({ id: cobrancaId, plano_id: plano.id }).first();
  if (!c) throw new HttpError(404, 'Parcela não encontrada.');
  return { plano, c };
}
// Uma operação por matrícula de cada vez: dois cliques não emitem duas vezes.
export const comTrava = (id, fn) => db.transaction(async (trx) => {
  const { rows } = await trx.raw('select pg_try_advisory_xact_lock(1262833749, ?) as ok', [id]);
  if (!rows[0].ok) throw new HttpError(409, 'As cobranças desta matrícula já estão sendo processadas. Aguarde alguns segundos.');
  return fn();
});

export async function listar(id) {
  const p = await planoVivo(id);
  const itens = p ? await db('cobrancas').where({ plano_id: p.id }).orderBy('numero') : [];
  const recs = new Map((p ? await db('recebimentos_escola as r').leftJoin('usuarios as u', 'u.id', 'r.criado_por').whereIn('r.cobranca_id', itens.map((c) => c.id)).whereNot({ 'r.situacao': 'cancelada' }).select('r.*', 'u.nome_completo as por') : []).map((x) => [x.cobranca_id, x]));
  const comps = new Map((itens.length ? await comp.controle().whereIn('x.cobranca_id', itens.map((c) => c.id)).select(comp.camposControle()) : []).map((x) => [x.cobranca_id, x]));
  const ocupada = (c) => recs.has(c.id) || comps.has(c.id); // já paga por outro caminho: não oferece boleto nem Pix
  const rec = (x) => (x ? { id: x.id, situacao: x.situacao, valor: Number(x.valor), data: x.data, forma: x.forma, comprovante: x.comprovante, observacao: x.observacao, erro: x.erro, por: x.por, em: x.created_at, ...validacao(x) } : null);
  return {
    ligada: kedu.ligada(),
    ambiente: kedu.ambiente(),
    cartao: await kedu.cartaoLiberado(),
    situacao: p?.status || null,
    sincronizado_em: p?.sincronizado_em || null,
    kedu: await naKedu.resumo(id, p),
    parcelas: itens.map((c) => ({ id: c.id, numero: c.numero, vencimento: c.vencimento, segunda_via: c.segunda_via, valor: Number(c.desconto) > 0 && c.status === 'PAID' && c.valor_pago != null ? Number(c.valor_pago) : valorNoDia(c), integral: Number(c.valor), desconto: Number(c.desconto), garantida: c.garantida, status: c.status, linha_digitavel: ocupada(c) ? null : c.linha_digitavel, pix: ocupada(c) ? null : c.pix, valor_pago: c.valor_pago == null ? null : Number(c.valor_pago), pago_em: c.pago_em, forma: c.forma, recebimento: rec(recs.get(c.id)), comprovante: comp.publico(comps.get(c.id)) })),
  };
}

export async function vinculo(tipo, localId, criar) {
  const chave = { ambiente: kedu.ambiente(), tipo, local_id: localId };
  const v = await db('kedu_vinculos').where(chave).first();
  if (v) return v.ref_id;
  const ref = await criar();
  await db('kedu_vinculos').insert({ ...chave, ref_id: ref });
  return ref;
}

/** Aluno na Kedu, ligado a este responsável: quem assina pode mudar de um ano para o outro. */
export async function vinculoDoAluno(aluno, responsavelRef) {
  let novo = false;
  const ref = await vinculo('aluno', aluno.id, async () => { novo = true; return (await kedu.acharDependente(aluno.nome_completo, responsavelRef)) || kedu.incluirDependente(aluno, responsavelRef); });
  if (!novo) await kedu.ligarResponsavel(ref, responsavelRef);
  return ref;
}

/** `semGarantia`: escolha da secretaria quando os vencimentos não cabem no contrato da Kedu. */
export async function gerar(id, usuarioId, { semGarantia = false } = {}) {
  kedu.exigeConfigurada();
  await naKedu.esperar(id); // o envio do contrato pode estar em andamento logo depois da assinatura
  return comTrava(id, async () => {
    const e = await estado(id);
    const m = e.matricula;
    if (m.status === 'ativa') throw new HttpError(409, 'Matrícula já efetivada.');
    if (!e.checks.assinado) throw new HttpError(409, 'As cobranças só são geradas depois da assinatura do contrato.');
    if (e.checks.parcela) throw new HttpError(409, 'A 1ª parcela já foi confirmada à mão. Desfaça a confirmação antes de gerar as cobranças.');
    const termos = kedu.comGarantia() ? await naKedu.termosPara(m) : termosDa(m);
    if (termos.isento) termosDa(m); // bolsa integral: explica que não há o que cobrar
    const { aluno, responsaveis } = await carregar(m.aluno_id);
    const p = responsaveis[m.responsavel_chave];
    exigeCadastro(p);

    let plano = await planoVivo(id);
    if (plano?.status === 'ativo') throw new HttpError(409, 'As cobranças desta matrícula já foram geradas.');
    if (plano && plano.ambiente !== kedu.ambiente()) throw new HttpError(409, 'Há uma geração incompleta em outro ambiente da Kedu.');
    const teto = plano ? null : await kedu.tetoDaParcela({ agora: true }); // na hora de cobrar, vale o limite de agora
    if (teto && termos.valor > teto) throw new HttpError(409, kedu.passaDoTeto(brl(teto)));
    const garantido = plano ? plano.garantido : kedu.comGarantia() && !(semGarantia && !termos.cabe);
    if (garantido && !plano && !termos.cabe) throw new HttpError(409, termos.motivo || naKedu.NAO_CABE);
    const criarPlano = async () => { [plano] = await db('cobranca_planos').insert({ matricula_id: id, ambiente: kedu.ambiente(), garantido, identificador: `CSM-${m.ano}-${id}-${crypto.randomBytes(4).toString('hex')}`, criado_por: usuarioId }).returning('*'); };

    let remoto; let combinado = termos;
    if (garantido) {
      const linha = await naKedu.garantirEnvio(id, { m, aluno, p }); // falhou aqui: nenhuma cobrança começou a ser gerada
      if (!plano) await criarPlano();
      remoto = await naKedu.parcelasDoContrato(linha);
      combinado = linha.termos;
    } else {
      const retomada = !!plano;
      if (!plano) await criarPlano();
      // tentativa anterior pode ter criado o plano sem a resposta chegar: procura antes de criar outro
      remoto = retomada ? await kedu.planoPorIdentificador(plano.identificador) : null;
      if (!remoto) {
        const responsavelRef = await vinculo('pessoa', p.id, async () => (await kedu.acharResponsavel(soDigitos(p.cpf))) || kedu.incluirResponsavel(p));
        const dependenteRef = await vinculoDoAluno(aluno, responsavelRef);
        const parcelas = termos.vencimentos.map((vencimento, i) => ({ numero: i + 1, vencimento, valor: termos.valor, desconto: termos.desconto }));
        remoto = await kedu.planoPorRef(await kedu.criarPlano({ responsavelRef, dependenteRef, identificador: plano.identificador, parcelas }));
      }
    }
    if (remoto?.cobrancas.length !== m.parcelas) throw new HttpError(502, `A Kedu devolveu ${remoto?.cobrancas.length || 0} de ${m.parcelas} parcelas. Tente de novo; nada será cobrado em dobro.`);
    const ordem = [...remoto.cobrancas].sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.codigo - b.codigo);
    // boleto errado não chega à família: a geração para aqui e a secretaria pode desistir dela
    const parar = (texto) => { throw new HttpError(502, `${texto} Desista desta geração e avise o suporte.`); };
    const errada = ordem.find((c) => Math.abs(c.desconto - combinado.desconto) > 0.01 || Math.abs(c.valor - combinado.valor) > 0.01);
    if (errada) parar(`A Kedu gerou a parcela com valor ${brl(errada.valor)} e desconto ${brl(errada.desconto)}; o certo é ${brl(combinado.valor)} e ${brl(combinado.desconto)}.`);
    if (garantido) {
      const n = ordem.findIndex((c, i) => c.vencimento !== combinado.vencimentos[i]);
      if (n >= 0) parar(`A Kedu gerou a parcela ${n + 1} para ${dataBr(ordem[n].vencimento)}; o certo é ${dataBr(combinado.vencimentos[n])}.`);
      if (ordem.some((c) => c.garantida === false)) parar('A Kedu gerou parcelas sem garantia.');
    }
    await db.transaction(async (trx) => {
      for (const [i, c] of ordem.entries()) await trx('cobrancas').insert({ plano_id: plano.id, numero: i + 1, origem_id: c.codigo, desconto: combinado.desconto, ...campos(c) });
      await trx('cobranca_planos').where({ id: plano.id }).update({ ref_id: remoto.ref, status: 'ativo', sincronizado_em: new Date() });
      await evento(trx, id, 'cobrancas_geradas', 'Cobranças geradas', `${m.parcelas} parcelas de ${brl(termos.liquido)}${combinado.desconto > 0 ? ` até o vencimento (${brl(combinado.valor)} depois)` : ''} na Kedu (${kedu.ambiente()})${!garantido ? ', sem garantia' : ordem.every((c) => c.garantida) ? ', com garantia' : ', pelo contrato'}.`, usuarioId);
    });
  });
}

const campos = (c) => ({
  garantida: c.garantida, segunda_via: c.segunda_via,
  vencimento: c.vencimento, valor: c.valor, status: c.status, ref_id: c.ref, linha_digitavel: c.linha_digitavel, pix: c.pix,
  valor_pago: c.valor_pago, pago_em: c.pago_em, forma: c.forma, updated_at: new Date(),
});

// paga vale mais que qualquer outra via; senão, a via mais nova
function viaAtual(remoto, origemId) {
  const vias = (remoto?.cobrancas || []).filter((x) => x.origem === origemId).sort((a, b) => a.codigo - b.codigo);
  return vias.find((x) => x.status === 'PAID') || vias.at(-1);
}

/** Atualiza as parcelas pela Kedu e envia as baixas que estavam esperando. */
export async function sincronizar(id, usuarioId) {
  const plano = await atualizarParcelas(id, usuarioId);
  if (await enviarBaixas(id, plano)) await atualizarParcelas(id, usuarioId);
}

/** Consulta a Kedu. Confirma a 1ª parcela quando ela foi paga lá ou recebida na escola. */
async function atualizarParcelas(id, usuarioId) {
  const plano = await exigePlano(id);
  const remoto = await kedu.planoPorRef(plano.ref_id);
  if (!remoto) throw new HttpError(502, 'A Kedu não encontrou estas cobranças.');
  await db.transaction(async (trx) => {
    const atual = await trx('cobranca_planos').where({ id: plano.id }).forUpdate().first();
    if (atual.status !== 'ativo') return;
    for (const c of await trx('cobrancas').where({ plano_id: plano.id })) {
      const via = viaAtual(remoto, c.origem_id);
      if (!via) continue;
      await trx('cobrancas').where({ id: c.id }).update(campos(via));
      await acertarRecebimento(trx, id, c, via);
      await comp.acertarComprovante(trx, id, c, via.status);
    }
    await trx('cobranca_planos').where({ id: plano.id }).update({ sincronizado_em: new Date() });
    const m = await trx('matriculas').where({ id }).forUpdate().first();
    const p1 = await trx('cobrancas').where({ plano_id: plano.id, numero: 1 }).first();
    const naEscola = p1.status !== 'PAID' && !!(await recebimentoVivo(p1.id, trx)); // dinheiro já recebido: a baixa na Kedu ainda pode estar a caminho
    const provisoria = p1.status !== 'PAID' && (await comp.comprovanteVivo(p1.id, trx))?.situacao === 'aguardando'; // o prazo é cobrado na efetivação e no alerta
    const paga = p1.status === 'PAID' || naEscola || provisoria;
    const ultimo = (await trx('matricula_eventos').where({ matricula_id: id }).whereIn('tipo', ['parcela_confirmada', 'parcela_desfeita']).orderBy('id', 'desc').first())?.tipo;
    if (paga && (!m.parcela1_confirmada_em || ultimo === 'parcela_desfeita')) {
      await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: new Date(), parcela1_confirmada_por: null, updated_at: new Date() });
      await evento(trx, id, 'parcela_confirmada', '1ª parcela paga', naEscola ? 'Recebida na escola.' : provisoria ? 'Provisória, pelo comprovante enviado.' : `${brl(p1.valor_pago ?? p1.valor)} confirmados pela Kedu.`, null);
    } else if (!paga && m.parcela1_confirmada_em && ultimo !== 'parcela_desfeita') {
      // estorno ou baixa desfeita: antes de efetivar, a confirmação cai; depois, fica só o alerta (cancelar matrícula é decisão da escola)
      if (m.status !== 'ativa') await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: null, updated_at: new Date() });
      await evento(trx, id, 'parcela_desfeita', 'Pagamento da 1ª parcela desfeito', 'A Kedu informou que o pagamento não vale mais.', usuarioId);
    }
  });
  await encerrarCartoes(plano.id, (q) => q.where((w) => w.where({ status: 'PAID' }).orWhereExists(db('recebimentos_escola').whereRaw('cobranca_id = cobrancas.id').whereNot({ situacao: 'cancelada' })).orWhereExists(db('comprovantes_pagamento').whereRaw('cobranca_id = cobrancas.id').whereNot({ situacao: 'recusado' }))));
  return plano;
}

/* ---------- cartão ---------- */
export const ABERTAS = ['PENDING', 'OVERDUE', 'EXPIRED', 'AWAITING_REGISTRATION'];
const semCartao = { cartao_ref: null, cartao_cobranca: null, cartao_url: null, cartao_expira: null };

/** Fecha o link de cartão que sobrou aberto, para ninguém pagar duas vezes. Se falhar, a próxima consulta tenta de novo. */
export async function encerrarCartoes(planoId, filtro = (q) => q) {
  for (const c of await filtro(db('cobrancas').where({ plano_id: planoId }).whereNotNull('cartao_ref'))) {
    try {
      const l = (await kedu.linksDaCobranca(c.cartao_cobranca)).find((x) => x.ref === c.cartao_ref);
      if (l?.aberto) await kedu.cancelarLinkCartao(c.cartao_ref, 'Parcela paga por outro meio ou cancelada.');
      await db('cobrancas').where({ id: c.id, cartao_ref: c.cartao_ref }).update(semCartao);
    } catch (e) { console.error('cobranças: link de cartão', c.id, e.message); }
  }
}

/** Endereço para pagar a parcela no cartão, à vista. Reaproveita o link ainda aberto. */
export async function cartao(id, cobrancaId) {
  if (!config.kedu.cartao) throw new HttpError(409, 'O pagamento no cartão está desligado.');
  return comTrava(id, async () => {
    const { plano, c } = await exigeCobranca(id, cobrancaId);
    if (!ABERTAS.includes(c.status)) throw new HttpError(409, 'Esta parcela não está em aberto.');
    await exigeSemRecebimento(c);
    if (c.cartao_url && new Date(c.cartao_expira) > new Date(Date.now() + 10 * 60_000)) return c.cartao_url;
    const via = (await kedu.planoPorRef(plano.ref_id))?.cobrancas.find((x) => x.ref === c.ref_id);
    if (!via || !ABERTAS.includes(via.status)) throw new HttpError(409, 'Esta parcela não está mais em aberto. Atualize a página.');
    const valido = (l) => l.aberto && /^https:\/\//.test(l.url || '') && new Date(l.expira) > new Date(Date.now() + 10 * 60_000);
    let link = (await kedu.linksDaCobranca(via.codigo)).find(valido);
    if (!link) {
      if (!(await kedu.criarLinkCartao({ codigo: via.codigo, expira: `${somaDias(hoje(), 3)}T03:00:00.000Z` }))) throw new HttpError(502, 'A Kedu não criou o link do cartão.');
      link = (await kedu.linksDaCobranca(via.codigo)).find(valido);
    }
    if (!link) throw new HttpError(502, 'A Kedu criou o link do cartão, mas não devolveu o endereço.');
    await db('cobrancas').where({ id: c.id }).update({ cartao_ref: link.ref, cartao_cobranca: via.codigo, cartao_url: link.url, cartao_expira: link.expira });
    return link.url;
  });
}

export async function cancelar(id, motivo, usuarioId) {
  const texto = String(motivo || '').trim();
  if (texto.length < 5) throw new HttpError(400, 'Informe o motivo do cancelamento.');
  const incompleto = (await planoVivo(id))?.status === 'criando';
  if (!incompleto) await sincronizar(id, usuarioId);
  return comTrava(id, async () => {
    if (incompleto) { // geração que não terminou: se a Kedu chegou a criar o plano, conclui o cancelamento lá também
      const p = await planoVivo(id);
      if (p?.status !== 'criando' || p.ambiente !== kedu.ambiente()) throw new HttpError(409, 'A situação mudou. Atualize a página.');
      const remoto = p.garantido ? await naKedu.planoDoContrato(id) : await kedu.planoPorIdentificador(p.identificador);
      if (!remoto && p.garantido && await naKedu.gerandoParcelas(id)) throw new HttpError(409, 'A Kedu ainda pode estar gerando estas parcelas. Espere alguns minutos e tente de novo.');
      if (remoto) {
        const r = await kedu.cancelarPlano(remoto.ref, texto.slice(0, 200));
        if (r.falhas) throw new HttpError(502, 'A Kedu não cancelou todas as parcelas. Tente de novo.');
      }
      await db('cobranca_planos').where({ id: p.id }).update({ status: 'cancelado' });
      await evento(db, id, 'cobrancas_canceladas', 'Geração de cobranças cancelada', texto.slice(0, 300), usuarioId);
      await naKedu.cancelarEnviada(id);
      return;
    }
    const plano = await exigePlano(id);
    if ((await db('matriculas').where({ id }).first()).status === 'ativa') throw new HttpError(409, 'Matrícula já efetivada: as cobranças não podem ser canceladas por aqui.');
    if (await db('cobrancas').where({ plano_id: plano.id }).whereIn('status', ['PAID', 'PARTIALLY_PAID']).first()) throw new HttpError(409, 'Há parcela paga. Trate o estorno com a Kedu antes de cancelar.');
    if (await db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').where({ 'c.plano_id': plano.id }).whereNot({ 'r.situacao': 'cancelada' }).first('r.id')) throw new HttpError(409, 'Há parcela recebida na escola. Cancele o recebimento antes de cancelar as cobranças.');
    if (await db('comprovantes_pagamento as x').join('cobrancas as c', 'c.id', 'x.cobranca_id').where({ 'c.plano_id': plano.id }).whereNot({ 'x.situacao': 'recusado' }).first('x.id')) throw new HttpError(409, 'Há comprovante de pagamento em análise. Resolva o comprovante antes de cancelar as cobranças.');
    const r = await kedu.cancelarPlano(plano.ref_id, texto.slice(0, 200));
    await encerrarCartoes(plano.id);
    if (r.falhas) { await sincronizar(id, usuarioId); throw new HttpError(502, `A Kedu não cancelou ${r.falhas} de ${r.total} parcelas. Confira a lista e tente de novo.`); }
    await db.transaction(async (trx) => {
      await trx('cobranca_planos').where({ id: plano.id }).update({ status: 'cancelado' });
      await evento(trx, id, 'cobrancas_canceladas', 'Cobranças canceladas', texto.slice(0, 300), usuarioId);
    });
    await naKedu.cancelarEnviada(id);
  });
}

export async function boleto(id, cobrancaId) {
  const { c } = await exigeCobranca(id, cobrancaId);
  await exigeSemRecebimento(c);
  const url = await kedu.enderecoBoleto(c.ref_id);
  if (!/^https:\/\//.test(url)) throw new HttpError(502, 'A Kedu devolveu um endereço de boleto inválido.');
  return url;
}

/* ---------- recebido na escola ---------- */
// O recebimento é salvo primeiro; a baixa na Kedu é enviada quando ela aceitar. Nenhuma falha lá apaga o que foi registrado aqui.
const ESPERAR = ['AWAITING_REGISTRATION', 'AWAITING_GENERATION'];
const ACEITAM_BAIXA = ['PENDING', 'OVERDUE', 'EXPIRED'];
const ESPERA_REGISTRO_MIN = 10;
const INTERVALOS_MIN = [1, 5, 15, 30, 60]; // entre falhas temporárias; o último se repete
const MAX_FALHAS = 10;
const ALERTA_HORAS = 3; // sem validação da Kedu depois disso: alerta para todos
const NOME_FORMA = { dinheiro: 'dinheiro', pix_escola: 'Pix da escola', maquineta_escola: 'maquininha da escola' };
const DUPLICADA = 'Esta cobrança já consta como paga de outra forma na Kedu. Verifique se a família pagou duas vezes.';
const NAO_ENTROU = 'A Kedu aceitou a baixa, mas a cobrança continua em aberto lá.';
const DESFEITA = 'A baixa foi desfeita direto na Kedu.';
const emMinutos = (n) => new Date(Date.now() + n * 60_000);
const recebimentoVivo = (cobrancaId, trx = db) => trx('recebimentos_escola').where({ cobranca_id: cobrancaId }).whereNot({ situacao: 'cancelada' }).first();
export async function exigeSemRecebimento(c) {
  if (await recebimentoVivo(c.id)) throw new HttpError(409, 'Esta parcela já foi recebida na escola.');
  if (await comp.comprovanteVivo(c.id)) throw new HttpError(409, 'Esta parcela tem um comprovante de pagamento em análise. Resolva o comprovante antes.');
}

/** Acerta o recebimento com o que a Kedu mostra agora. Roda junto da atualização das parcelas. */
async function acertarRecebimento(trx, matriculaId, c, via) {
  const rec = await recebimentoVivo(c.id, trx);
  if (!rec) return;
  const paga = via.status === 'PAID';
  if (paga && kedu.ehEstaBaixa(via, rec)) {
    if (!rec.validada_em) await validar(trx, matriculaId, rec, c.numero);
  } else if (paga) await verificar(trx, matriculaId, rec, c.numero, DUPLICADA);
  // folga de 10 minutos: a consulta logo depois da baixa pode ainda vir com o status antigo
  else if (rec.situacao === 'concluida' && Date.now() - new Date(rec.concluida_em) > 600_000) await verificar(trx, matriculaId, rec, c.numero, rec.validada_em ? DESFEITA : NAO_ENTROU);
}
/** A Kedu aceitou o pedido. Só vira validada quando uma consulta mostrar a parcela paga. */
const enviada = (rec) => db('recebimentos_escola').where({ id: rec.id }).update({ situacao: 'concluida', concluida_em: new Date(), ultima_em: new Date(), proxima_em: emMinutos(1), erro: null, updated_at: new Date() });
async function validar(trx, matriculaId, rec, numero) {
  await trx('recebimentos_escola').where({ id: rec.id }).update({ situacao: 'concluida', concluida_em: rec.concluida_em || new Date(), validada_em: new Date(), ultima_em: new Date(), erro: null, updated_at: new Date() });
  await evento(trx, matriculaId, 'baixa_concluida', `Baixa da parcela ${numero} validada na Kedu`, `${brl(rec.valor)}, ${NOME_FORMA[rec.forma]}.`, null);
}
async function verificar(trx, matriculaId, rec, numero, erro) {
  if (rec.situacao === 'verificar' && rec.erro === erro) return;
  await trx('recebimentos_escola').where({ id: rec.id }).update({ situacao: 'verificar', erro: erro.slice(0, 300), concluida_em: null, validada_em: null, ultima_em: new Date(), updated_at: new Date() });
  await evento(trx, matriculaId, 'baixa_verificar', `Verificar a baixa da parcela ${numero}`, erro.slice(0, 300), null);
}

/** A escola aceitou o valor com desconto depois do vencimento: a Kedu precisa saber que a diferença foi perdoada. */
const descontoMantido = (c, rec) => (Number(c.desconto) > 0 && rec.data > ultimoDiaDoDesconto(c.vencimento) && Math.abs(Number(rec.valor) - (Number(c.valor) - Number(c.desconto))) < 0.01 ? Number(c.desconto) : 0);

/** Envia as baixas que esperam. Tela, aviso da Kedu e rotina periódica passam por aqui. Devolve se alguma foi enviada. */
async function enviarBaixas(id, plano) {
  const fila = await db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').where({ 'c.plano_id': plano.id, 'r.situacao': 'aguardando' })
    .where((q) => q.where('r.proxima_em', '<=', new Date()).orWhere((x) => x.whereIn('r.status_kedu', ESPERAR).whereNotIn('c.status', ESPERAR))).orderBy('c.numero').select('r.id', 'c.numero', 'c.origem_id', 'c.vencimento', 'c.valor', 'c.desconto');
  if (!fila.length) return false;
  let enviou = false;
  try {
    await comTrava(id, async () => {
      // consulta de novo dentro da trava: depois de uma queda, mostra se a baixa anterior entrou
      let remoto;
      try { remoto = await kedu.planoPorRef(plano.ref_id); } catch (e) { for (const f of fila) await falhou(id, f, e); return; }
      for (const f of fila) {
        const rec = await db('recebimentos_escola').where({ id: f.id, situacao: 'aguardando' }).first();
        if (!rec) continue;
        const via = viaAtual(remoto, f.origem_id);
        if (!via) { await verificar(db, id, rec, f.numero, 'A Kedu não encontrou esta cobrança.'); continue; }
        if (via.status === 'PAID') { enviou = true; continue; } // a atualização seguinte decide se é a nossa
        if (ESPERAR.includes(via.status)) { await esperar(rec, via.status); continue; }
        if (!ACEITAM_BAIXA.includes(via.status)) { await verificar(db, id, rec, f.numero, 'A cobrança não está mais em aberto na Kedu.'); continue; }
        try {
          const ok = await kedu.baixaManual({ ref: via.ref, valor: Number(rec.valor), desconto: descontoMantido(f, rec), data: rec.data, forma: rec.forma, nota: ['Recebido na escola', rec.comprovante && `comprovante ${rec.comprovante}`, rec.observacao].filter(Boolean).join('. ').slice(0, 200) });
          if (ok) { await enviada(rec); enviou = true; } else await verificar(db, id, rec, f.numero, 'A Kedu não confirmou a baixa.');
        } catch (e) {
          if (kedu.faltaRegistro(e.message)) await esperar(rec, 'AWAITING_REGISTRATION');
          else await falhou(id, f, e);
        }
      }
    });
  } catch (e) { if (e.status !== 409) throw e; } // outra tela já está enviando
  return enviou;
}
const esperar = (rec, status) => db('recebimentos_escola').where({ id: rec.id }).update({ status_kedu: status, proxima_em: emMinutos(ESPERA_REGISTRO_MIN), ultima_em: new Date(), erro: null, updated_at: new Date() });
async function falhou(matriculaId, f, e) {
  if (!(e instanceof HttpError)) console.error('recebimento na escola', f.id, e.message);
  const rec = await db('recebimentos_escola').where({ id: f.id, situacao: 'aguardando' }).first();
  if (!rec) return;
  const n = rec.falhas + 1;
  const texto = e instanceof HttpError ? e.message : 'Erro inesperado ao enviar a baixa.';
  if (e instanceof HttpError && !e.temporario) return void await verificar(db, matriculaId, rec, f.numero, texto);
  if (n >= MAX_FALHAS) return void await verificar(db, matriculaId, rec, f.numero, `${n} tentativas sem sucesso. ${texto}`);
  await db('recebimentos_escola').where({ id: rec.id }).update({ falhas: n, ultima_em: new Date(), status_kedu: null, erro: texto.slice(0, 300), proxima_em: emMinutos(INTERVALOS_MIN[Math.min(n, INTERVALOS_MIN.length) - 1]), updated_at: new Date() });
}
/** Rotina periódica: cobre aviso perdido, servidor reiniciado e Kedu fora do ar. */
export async function enviarPendentes() {
  if (!kedu.ligada()) return;
  await comp.consultarPendentes(kedu.ambiente()).catch((e) => console.error('comprovantes:', e.message));
  const l = await db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').join('cobranca_planos as p', 'p.id', 'c.plano_id')
    .whereIn('r.situacao', ['aguardando', 'concluida']).whereNull('r.validada_em').where({ 'p.status': 'ativo', 'p.ambiente': kedu.ambiente() }).where('r.proxima_em', '<=', new Date()).groupBy('p.id').orderByRaw('min(r.proxima_em)').limit(50).select('p.*');
  for (const p of l) {
    try { await sincronizar(p.matricula_id, null); } catch (e) {
      // nem a consulta funcionou: conta a tentativa para não insistir a cada rodada
      const fila = await db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').where({ 'c.plano_id': p.id, 'r.situacao': 'aguardando' }).where('r.proxima_em', '<=', new Date()).select('r.id', 'c.numero');
      for (const f of fila) await falhou(p.matricula_id, f, e).catch((x) => console.error('recebimento na escola', f.id, x.message));
    }
  }
}

/** Valor da parcela na data em que a família pagou. Vencida: integral, com o desconto mantido e com juros e multa. */
export async function valorNaData(id, cobrancaId, data) {
  const { c } = await exigeCobranca(id, cobrancaId);
  if (!ehData(data) || data > hoje()) throw new HttpError(400, 'Data do recebimento inválida.');
  const original = valorNoDia(c, data);
  const comDesconto = Number(c.desconto) > 0 && original === Number(c.valor) ? Math.round((original - Number(c.desconto)) * 100) / 100 : null;
  if (data <= ultimoDiaDoDesconto(c.vencimento)) return { original, com_desconto: null, atualizado: null };
  const v = Math.round((await kedu.valorAtualizado(c.ref_id, data)) * 100) / 100;
  return { original, com_desconto: comDesconto, atualizado: v > original ? v : null };
}

const pareceCartao = (s) => (s.replace(/[ .-]/g, '').match(/\d{13,19}/g) || []).some((n) => [...n].reverse().reduce((t, d, i) => { const x = Number(d) * (i % 2 ? 2 : 1); return t + (x > 9 ? x - 9 : x); }, 0) % 10 === 0);

export async function recebidoNaEscola(id, cobrancaId, b, usuarioId) {
  if (!Object.hasOwn(kedu.FORMAS_NA_ESCOLA, b.forma || '')) throw new HttpError(400, 'Escolha a forma do recebimento.');
  const data = b.data || hoje();
  if (!ehData(data) || data > hoje() || data < somaDias(hoje(), -366)) throw new HttpError(400, 'Data do recebimento inválida.');
  const comprovante = String(b.comprovante || '').trim().slice(0, 100) || null;
  const observacao = String(b.observacao || '').trim().slice(0, 200) || null;
  if (pareceCartao(`${comprovante || ''}`) || pareceCartao(`${observacao || ''}`)) throw new HttpError(400, 'Não escreva o número do cartão. Use o NSU ou o código de autorização do comprovante.');
  await sincronizar(id, usuarioId).catch((e) => { if (!e.temporario) throw e; }); // Kedu fora do ar não impede registrar
  await comTrava(id, async () => {
    const { plano, c } = await exigeCobranca(id, cobrancaId);
    await exigeSemRecebimento(c);
    if (![...ACEITAM_BAIXA, ...ESPERAR].includes(c.status)) throw new HttpError(409, c.status === 'PAID' ? 'Esta parcela já está paga na Kedu.' : 'Esta parcela não está em aberto.');
    let valor = b.manter_desconto === true ? Math.round((Number(c.valor) - Number(c.desconto)) * 100) / 100 : valorNoDia(c, data);
    if (b.com_encargos === true) {
      const v = await valorNaData(id, cobrancaId, data);
      if (v.atualizado == null || v.atualizado !== Number(b.valor_visto)) throw new HttpError(409, 'O valor com juros e multa mudou. Confira de novo antes de registrar.');
      valor = v.atualizado;
    }
    await db.transaction(async (trx) => {
      try { await trx('recebimentos_escola').insert({ cobranca_id: c.id, valor, data, forma: b.forma, comprovante, observacao, status_kedu: ESPERAR.includes(c.status) ? c.status : null, criado_por: usuarioId }); } catch (e) {
        if (e.code === '23505') throw new HttpError(409, 'Esta parcela já foi recebida na escola.');
        throw e;
      }
      await evento(trx, id, 'recebido_escola', `Parcela ${c.numero} recebida na escola`, [`${brl(valor)} em ${data.split('-').reverse().join('/')}, ${NOME_FORMA[b.forma]}`, comprovante && `comprovante ${comprovante}`, observacao].filter(Boolean).join('. ').slice(0, 300), usuarioId);
      if (c.numero === 1) {
        await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: new Date(), parcela1_confirmada_por: usuarioId, updated_at: new Date() });
        await evento(trx, id, 'parcela_confirmada', '1ª parcela confirmada', 'Paga na escola. A matrícula já pode ser efetivada.', usuarioId);
      }
    });
    await encerrarCartoes(plano.id, (q) => q.where({ id: c.id }));
  });
  await sincronizar(id, usuarioId).catch(async (e) => { // já está salvo; a rotina tenta de novo
    console.error('recebimento na escola: envio', id, e.message);
    const f = await db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').where({ 'c.id': cobrancaId, 'r.situacao': 'aguardando' }).first('r.id', 'c.numero');
    if (f) await falhou(id, f, e);
  });
}

async function exigeRecebimento(id, recebimentoId) {
  const plano = await exigePlano(id);
  const r = await db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').where({ 'r.id': recebimentoId, 'c.plano_id': plano.id }).first('r.*', 'c.numero', 'c.origem_id');
  if (!r || r.situacao === 'cancelada') throw new HttpError(404, 'Recebimento não encontrado.');
  return { plano, r };
}
export async function reenviarBaixa(id, recebimentoId, usuarioId) {
  const { r } = await exigeRecebimento(id, recebimentoId);
  if (r.validada_em) throw new HttpError(409, 'A baixa já está validada na Kedu.');
  // baixa já aceita só precisa da consulta; repetir o envio poderia dar baixa duas vezes
  if (r.situacao !== 'concluida') await db('recebimentos_escola').where({ id: r.id }).whereIn('situacao', ['verificar', 'aguardando']).update({ situacao: 'aguardando', falhas: 0, status_kedu: null, proxima_em: new Date(), updated_at: new Date() });
  await evento(db, id, 'baixa_nova_tentativa', `Nova tentativa de baixa da parcela ${r.numero}`, null, usuarioId);
  await sincronizar(id, usuarioId).catch((e) => falhou(id, r, e));
}
/** O mesmo, a partir da tela de controle, que só conhece o recebimento. */
export async function reenviarPorRecebimento(recebimentoId, usuarioId) {
  const x = await baixas().where({ 'r.id': recebimentoId }).first('m.id');
  if (!x) throw new HttpError(404, 'Recebimento não encontrado.');
  await reenviarBaixa(x.id, recebimentoId, usuarioId);
}
/** Registro errado: desfaz a baixa na Kedu, se ela já entrou, e a parcela volta a ficar em aberto. Não devolve dinheiro. */
export async function cancelarRecebimento(id, recebimentoId, motivo, usuarioId) {
  const texto = String(motivo || '').trim().slice(0, 200);
  if (texto.length < 5) throw new HttpError(400, 'Informe o motivo.');
  await comTrava(id, async () => {
    const { plano, r } = await exigeRecebimento(id, recebimentoId);
    const via = viaAtual(await kedu.planoPorRef(plano.ref_id), r.origem_id);
    const nossa = via?.status === 'PAID' && kedu.ehEstaBaixa(via, r);
    if (nossa && !(await kedu.desfazerBaixa(via.ref, texto))) throw new HttpError(502, 'A Kedu não desfez a baixa. Nada foi alterado.');
    await db.transaction(async (trx) => {
      await trx('recebimentos_escola').where({ id: r.id }).update({ situacao: 'cancelada', cancelado_por: usuarioId, motivo_cancelamento: texto, updated_at: new Date() });
      if (nossa) await trx('cobrancas').where({ id: r.cobranca_id }).update({ status: 'PENDING', valor_pago: null, pago_em: null, forma: null });
      await evento(trx, id, 'recebimento_cancelado', `Recebimento da parcela ${r.numero} cancelado`, `${texto}${nossa ? ' (baixa desfeita na Kedu)' : ''}`.slice(0, 300), usuarioId);
      const m = await trx('matriculas').where({ id }).forUpdate().first();
      if (r.numero === 1 && (nossa || via?.status !== 'PAID')) {
        if (m.status !== 'ativa') await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: null, parcela1_confirmada_por: null, updated_at: new Date() });
        await evento(trx, id, 'parcela_desfeita', '1ª parcela voltou a ficar em aberto', 'O recebimento na escola foi cancelado.', usuarioId);
      }
    });
  });
  await sincronizar(id, usuarioId).catch((e) => { if (!e.temporario) throw e; });
}
/* ---------- controle das baixas ---------- */
/** Uma resposta só para "a Kedu validou?": validada, conferindo, aguardando, atrasada (passou de 3 horas) ou problema. */
function validacao(r) {
  const passou = Date.now() - new Date(r.created_at) > ALERTA_HORAS * 36e5;
  const estadoBaixa = r.validada_em ? 'validada' : r.situacao === 'verificar' ? 'problema' : passou ? 'atrasada' : r.situacao === 'concluida' ? 'conferindo' : 'aguardando';
  const motivo = r.validada_em ? null : r.erro
    || (r.situacao === 'concluida' ? 'A Kedu aceitou a baixa. Falta a consulta confirmar.' : ESPERAR.includes(r.status_kedu) ? 'A Kedu ainda está registrando o boleto e só aceita a baixa depois disso.' : 'A baixa ainda não foi enviada.');
  return { validacao: estadoBaixa, motivo, validada_em: r.validada_em, ultima_em: r.ultima_em, proxima_em: r.situacao === 'verificar' || r.validada_em ? null : r.proxima_em };
}
const baixas = () => db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').join('cobranca_planos as p', 'p.id', 'c.plano_id').join('matriculas as m', 'm.id', 'p.matricula_id').join('alunos as a', 'a.id', 'm.aluno_id').leftJoin('usuarios as u', 'u.id', 'r.criado_por').whereNot({ 'r.situacao': 'cancelada' });
const atrasadas = (q) => q.whereNull('r.validada_em').where((x) => x.where({ 'r.situacao': 'verificar' }).orWhere('r.created_at', '<', new Date(Date.now() - ALERTA_HORAS * 36e5)));

/** Números do controle. Serve ao alerta e, no futuro, ao card do dashboard. */
export async function resumoBaixas() {
  const n = async (q) => { const x = await q.first(db.raw('count(*)::int as qtd'), db.raw('coalesce(sum(r.valor), 0)::float as valor')); return { qtd: x.qtd, valor: x.valor }; };
  const k = async (q) => { const l = await q.select(comp.CAMPOS_VALOR); return { qtd: l.length, valor: l.reduce((s, x) => s + comp.valorPago(x), 0) }; };
  const soma = (a, b) => ({ qtd: a.qtd + b.qtd, valor: Math.round((a.valor + b.valor) * 100) / 100 });
  const [a1, a2, s1, s2, v1, v2] = await Promise.all([n(atrasadas(baixas())), k(comp.foraDoPrazo(comp.controle())), n(baixas().whereNull('r.validada_em')), k(comp.controle().whereNot({ 'x.situacao': 'validado' })), n(baixas().whereNotNull('r.validada_em')), k(comp.controle().where({ 'x.situacao': 'validado' }))]);
  const [alerta, semValidacao, validadas] = [soma(a1, a2), soma(s1, s2), soma(v1, v2)];
  return { horas: ALERTA_HORAS, alerta, no_prazo: { qtd: semValidacao.qtd - alerta.qtd, valor: Math.round((semValidacao.valor - alerta.valor) * 100) / 100 }, validadas };
}
/** completo = quem trabalha com cobranças. Os demais veem só o que falta validar, sem valores nem comprovante. */
export async function controleBaixas({ filtro, busca, completo }) {
  const q = baixas().select('r.*', 'c.numero', 'm.id as matricula_id', 'm.ano', 'a.nome_completo as aluno', 'u.nome_completo as por');
  if (filtro === 'validadas' && completo) q.whereNotNull('r.validada_em').orderBy('r.validada_em', 'desc'); else q.whereNull('r.validada_em').orderBy('r.created_at');
  const qc = comp.controle().select(comp.camposControle());
  if (filtro === 'validadas' && completo) qc.where({ 'x.situacao': 'validado' }).orderBy('x.validado_em', 'desc'); else qc.whereNot({ 'x.situacao': 'validado' }).orderBy('x.created_at');
  const texto = String(busca || '').trim().slice(0, 80);
  if (texto) for (const y of [q, qc]) y.whereILike('a.nome_completo', `%${texto.replace(/[\\%_]/g, '\\$&')}%`);
  const resumo = await resumoBaixas();
  if (!completo) { delete resumo.validadas; delete resumo.alerta.valor; delete resumo.no_prazo.valor; }
  const daEscola = (await q.limit(200)).map((r) => ({
    tipo: 'escola', id: r.id, matricula_id: r.matricula_id, aluno: r.aluno, ano: r.ano, numero: r.numero, em: r.created_at, ...validacao(r),
    ...(completo ? { valor: Number(r.valor), data: r.data, forma: r.forma, comprovante: r.comprovante, por: r.por } : {}),
  }));
  const deBoleto = (await qc.limit(200)).map((x) => ({
    tipo: 'comprovante', id: x.id, matricula_id: x.matricula_id, aluno: x.aluno, ano: x.ano, numero: x.numero, em: x.created_at, ...comp.situacaoComprovante(x),
    ...(completo ? { valor: comp.valorPago(x), data: x.data, origem: x.origem, por: x.por } : {}),
  }));
  const itens = [...daEscola, ...deBoleto].sort(filtro === 'validadas' && completo ? (a, b) => new Date(b.validada_em) - new Date(a.validada_em) : (a, b) => new Date(a.em) - new Date(b.em)).slice(0, 200);
  return { completo, resumo, itens };
}

/* ---------- link da família ---------- */
/** 1ª parcela, do jeito que a família pode ver. Só existe depois do contrato assinado. */
export async function paraFamilia(id) {
  if (!kedu.pronta()) return null;
  const p = await planoVivo(id);
  const c = p?.status === 'ativo' ? await db('cobrancas').where({ plano_id: p.id, numero: 1 }).first() : null;
  const comprovante = c ? await comp.comprovanteVivo(c.id) : null;
  const analise = !!comprovante && comprovante.situacao !== 'validado';
  const recebida = !!c && !!(await recebimentoVivo(c.id));
  return {
    teste: kedu.ambiente() !== 'producao', cartao: await kedu.cartaoLiberado(),
    parcela: c ? { valor: valorNoDia(c), integral: Number(c.valor), desconto: Number(c.desconto), vencimento: c.segunda_via || c.vencimento, recebida, comprovante: analise ? { data: comprovante.data, prazo: comprovante.prazo, verificar: !comp.valeProvisorio(comprovante) } : null, aberta: !recebida && !comprovante && ABERTAS.includes(c.status), registrando: c.status === 'AWAITING_REGISTRATION', pix: recebida || comprovante ? null : c.pix, linha_digitavel: recebida || comprovante ? null : c.linha_digitavel } : null,
  };
}
export async function primeiraParcela(id) {
  const plano = await exigePlano(id);
  return (await db('cobrancas').where({ plano_id: plano.id, numero: 1 }).first()).id;
}
/** Consulta a Kedu no máximo uma vez a cada 10 segundos, por mais telas que a família abra. */
export async function atualizarParaFamilia(id) {
  const p = await planoVivo(id);
  if (p?.status !== 'ativo' || p.ambiente !== kedu.ambiente() || !kedu.ligada()) return;
  if (p.sincronizado_em && Date.now() - new Date(p.sincronizado_em) < 10_000) return;
  await sincronizar(id, null);
}
