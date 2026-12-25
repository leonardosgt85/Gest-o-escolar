// Cobranças da matrícula: gera as parcelas na Kedu, acompanha a situação e confirma a 1ª parcela sozinho.
import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, cpfValido, ehData, soDigitos } from '../util.js';
import { carregar } from './documentosService.js';
import * as kedu from '../integracoes/kedu/index.js';
import * as comp from './comprovantesService.js';
import { estado, evento } from './matriculasService.js';

const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const somaDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

/** Vencimentos mensais a partir de janeiro do ano letivo; o que já passou vai para daqui a 3 dias. */
export function vencimentos(ano, dia, quantidade, base = hoje()) {
  const minimo = somaDias(base, 3);
  return Array.from({ length: quantidade }, (_, i) => {
    const ultimo = new Date(Date.UTC(ano, i + 1, 0)); // último dia do mês (dia 31 em fevereiro vira 28)
    const v = `${ultimo.toISOString().slice(0, 8)}${String(Math.min(dia, ultimo.getUTCDate())).padStart(2, '0')}`;
    return v < minimo ? minimo : v;
  });
}

const planoVivo = (id, trx = db) => trx('cobranca_planos').where({ matricula_id: id }).whereNot({ status: 'cancelado' }).first();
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
    cartao: config.kedu.cartao,
    situacao: p?.status || null,
    sincronizado_em: p?.sincronizado_em || null,
    parcelas: itens.map((c) => ({ id: c.id, numero: c.numero, vencimento: c.vencimento, valor: Number(c.valor), status: c.status, linha_digitavel: ocupada(c) ? null : c.linha_digitavel, pix: ocupada(c) ? null : c.pix, valor_pago: c.valor_pago == null ? null : Number(c.valor_pago), pago_em: c.pago_em, forma: c.forma, recebimento: rec(recs.get(c.id)), comprovante: comp.publico(comps.get(c.id)) })),
  };
}

async function vinculo(tipo, localId, criar) {
  const chave = { ambiente: kedu.ambiente(), tipo, local_id: localId };
  const v = await db('kedu_vinculos').where(chave).first();
  if (v) return v.ref_id;
  const ref = await criar();
  await db('kedu_vinculos').insert({ ...chave, ref_id: ref });
  return ref;
}

export async function gerar(id, usuarioId) {
  kedu.exigeConfigurada();
  return comTrava(id, async () => {
    const e = await estado(id);
    const m = e.matricula;
    if (m.status === 'ativa') throw new HttpError(409, 'Matrícula já efetivada.');
    if (!e.checks.assinado) throw new HttpError(409, 'As cobranças só são geradas depois da assinatura do contrato.');
    if (e.checks.parcela) throw new HttpError(409, 'A 1ª parcela já foi confirmada à mão. Desfaça a confirmação antes de gerar as cobranças.');
    const valor = Math.round(Number(m.valor_parcela || 0) * (1 - Number(m.desconto_percentual || 0) / 100) * 100) / 100;
    if (!(valor > 0)) throw new HttpError(409, 'A parcela desta matrícula está sem valor. Confira o valor da turma e o desconto no passo 2.');
    if (!m.parcelas || !m.dia_vencimento) throw new HttpError(409, 'Faltam o número de parcelas e o dia do vencimento.');
    const { aluno, responsaveis } = await carregar(m.aluno_id);
    const p = responsaveis[m.responsavel_chave];
    if (!p) throw new HttpError(400, 'Defina o responsável no passo 2.');
    kedu.exigeDadosFicticios(p);
    const falta = [[cpfValido(p.cpf), 'CPF válido'], [p.email, 'e-mail'], [p.cep, 'CEP'], [p.rua, 'rua'], [p.numero, 'número'], [p.bairro, 'bairro'], [p.cidade, 'cidade'], [p.uf, 'UF']].filter(([ok]) => !ok).map(([, n]) => n);
    if (falta.length) throw new HttpError(400, `Complete o cadastro de ${p.nome} antes de gerar as cobranças. Falta: ${falta.join(', ')}.`, { falta });

    let plano = await planoVivo(id);
    if (plano?.status === 'ativo') throw new HttpError(409, 'As cobranças desta matrícula já foram geradas.');
    if (plano && plano.ambiente !== kedu.ambiente()) throw new HttpError(409, 'Há uma geração incompleta em outro ambiente da Kedu.');
    if (!plano) [plano] = await db('cobranca_planos').insert({ matricula_id: id, ambiente: kedu.ambiente(), identificador: `CSM-${m.ano}-${id}-${crypto.randomBytes(4).toString('hex')}`, criado_por: usuarioId }).returning('*');

    // tentativa anterior pode ter criado o plano sem a resposta chegar: procura antes de criar outro
    let remoto = await kedu.planoPorIdentificador(plano.identificador);
    if (!remoto) {
      const responsavelRef = await vinculo('pessoa', p.id, async () => (await kedu.acharResponsavel(soDigitos(p.cpf))) || kedu.incluirResponsavel(p));
      const dependenteRef = await vinculo('aluno', aluno.id, () => kedu.incluirDependente(aluno, responsavelRef));
      const parcelas = vencimentos(m.ano, m.dia_vencimento, m.parcelas).map((vencimento, i) => ({ numero: i + 1, vencimento, valor }));
      const ref = await kedu.criarPlano({ responsavelRef, dependenteRef, identificador: plano.identificador, parcelas });
      remoto = await kedu.planoPorRef(ref);
    }
    if (remoto?.cobrancas.length !== m.parcelas) throw new HttpError(502, `A Kedu devolveu ${remoto?.cobrancas.length || 0} de ${m.parcelas} parcelas. Tente de novo; nada será cobrado em dobro.`);
    await db.transaction(async (trx) => {
      const ordem = [...remoto.cobrancas].sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.codigo - b.codigo);
      for (const [i, c] of ordem.entries()) await trx('cobrancas').insert({ plano_id: plano.id, numero: i + 1, origem_id: c.codigo, ...campos(c) });
      await trx('cobranca_planos').where({ id: plano.id }).update({ ref_id: remoto.ref, status: 'ativo', sincronizado_em: new Date() });
      await evento(trx, id, 'cobrancas_geradas', 'Cobranças geradas', `${m.parcelas} parcelas de ${brl(valor)} na Kedu (${kedu.ambiente()}).`, usuarioId);
    });
  });
}

const campos = (c) => ({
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
      const remoto = await kedu.planoPorIdentificador(p.identificador);
      if (remoto) {
        const r = await kedu.cancelarPlano(remoto.ref, texto.slice(0, 200));
        if (r.falhas) throw new HttpError(502, 'A Kedu não cancelou todas as parcelas. Tente de novo.');
      }
      await db('cobranca_planos').where({ id: p.id }).update({ status: 'cancelado' });
      await evento(db, id, 'cobrancas_canceladas', 'Geração de cobranças cancelada', texto.slice(0, 300), usuarioId);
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
const ESPERA_REGISTRO_MIN = 15;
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

/** Envia as baixas que esperam. Tela, aviso da Kedu e rotina periódica passam por aqui. Devolve se alguma foi enviada. */
async function enviarBaixas(id, plano) {
  const fila = await db('recebimentos_escola as r').join('cobrancas as c', 'c.id', 'r.cobranca_id').where({ 'c.plano_id': plano.id, 'r.situacao': 'aguardando' })
    .where((q) => q.where('r.proxima_em', '<=', new Date()).orWhere((x) => x.whereIn('r.status_kedu', ESPERAR).whereNotIn('c.status', ESPERAR))).orderBy('c.numero').select('r.id', 'c.numero', 'c.origem_id');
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
          const ok = await kedu.baixaManual({ ref: via.ref, valor: Number(rec.valor), data: rec.data, forma: rec.forma, nota: ['Recebido na escola', rec.comprovante && `comprovante ${rec.comprovante}`, rec.observacao].filter(Boolean).join('. ').slice(0, 200) });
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

/** Valor original e, se já venceu, com juros e multa na data em que a família pagou. */
export async function valorNaData(id, cobrancaId, data) {
  const { c } = await exigeCobranca(id, cobrancaId);
  if (!ehData(data) || data > hoje()) throw new HttpError(400, 'Data do recebimento inválida.');
  const original = Number(c.valor);
  if (data <= c.vencimento) return { original, atualizado: null };
  const v = Math.round((await kedu.valorAtualizado(c.ref_id, data)) * 100) / 100;
  return { original, atualizado: v > 0 && v !== original ? v : null };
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
    let valor = Number(c.valor);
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
        await evento(trx, id, 'parcela_confirmada', '1ª parcela recebida na escola', brl(valor), usuarioId);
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
  const k = async (q) => { const x = await q.first(db.raw('count(*)::int as qtd'), db.raw('coalesce(sum(c.valor), 0)::float as valor')); return { qtd: x.qtd, valor: x.valor }; };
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
    ...(completo ? { valor: Number(x.valor), data: x.data, origem: x.origem, por: x.por } : {}),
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
    teste: kedu.ambiente() !== 'producao', cartao: config.kedu.cartao,
    parcela: c ? { valor: Number(c.valor), vencimento: c.vencimento, recebida, comprovante: analise ? { data: comprovante.data, prazo: comprovante.prazo, verificar: !comp.valeProvisorio(comprovante) } : null, aberta: !recebida && !comprovante && ABERTAS.includes(c.status), registrando: c.status === 'AWAITING_REGISTRATION', pix: recebida || comprovante ? null : c.pix, linha_digitavel: recebida || comprovante ? null : c.linha_digitavel } : null,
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

/* ---------- avisos (webhook) ---------- */
export async function processarAviso(corpo) {
  const refs = kedu.deAviso(corpo);
  if (!refs.length) return 0;
  const l = await db('cobrancas as c').join('cobranca_planos as p', 'p.id', 'c.plano_id').whereIn('c.ref_id', refs).where({ 'p.status': 'ativo', 'p.ambiente': kedu.ambiente() }).distinct('p.matricula_id');
  for (const x of l) await sincronizar(x.matricula_id, null);
  return l.length;
}
