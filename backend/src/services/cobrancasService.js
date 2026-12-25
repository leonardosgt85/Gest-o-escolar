// Cobranças da matrícula: gera as parcelas na Kedu, acompanha a situação e confirma a 1ª parcela sozinho.
import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { HttpError, cpfValido, ehData, soDigitos } from '../util.js';
import { carregar } from './documentosService.js';
import * as kedu from '../integracoes/kedu/index.js';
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
async function exigeCobranca(id, cobrancaId) {
  const plano = await exigePlano(id);
  const c = await db('cobrancas').where({ id: cobrancaId, plano_id: plano.id }).first();
  if (!c) throw new HttpError(404, 'Parcela não encontrada.');
  return { plano, c };
}
// Uma operação por matrícula de cada vez: dois cliques não emitem duas vezes.
const comTrava = (id, fn) => db.transaction(async (trx) => {
  const { rows } = await trx.raw('select pg_try_advisory_xact_lock(1262833749, ?) as ok', [id]);
  if (!rows[0].ok) throw new HttpError(409, 'As cobranças desta matrícula já estão sendo processadas. Aguarde alguns segundos.');
  return fn();
});

export async function listar(id) {
  const p = await planoVivo(id);
  const itens = p ? await db('cobrancas').where({ plano_id: p.id }).orderBy('numero') : [];
  return {
    ligada: kedu.ligada(),
    ambiente: kedu.ambiente(),
    cartao: config.kedu.cartao,
    situacao: p?.status || null,
    sincronizado_em: p?.sincronizado_em || null,
    parcelas: itens.map((c) => ({ id: c.id, numero: c.numero, vencimento: c.vencimento, valor: Number(c.valor), status: c.status, linha_digitavel: c.linha_digitavel, pix: c.pix, valor_pago: c.valor_pago == null ? null : Number(c.valor_pago), pago_em: c.pago_em, forma: c.forma })),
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

/** Consulta a Kedu e atualiza as parcelas. É a única porta que confirma a 1ª parcela. */
export async function sincronizar(id, usuarioId) {
  const plano = await exigePlano(id);
  const remoto = await kedu.planoPorRef(plano.ref_id);
  if (!remoto) throw new HttpError(502, 'A Kedu não encontrou estas cobranças.');
  await db.transaction(async (trx) => {
    const atual = await trx('cobranca_planos').where({ id: plano.id }).forUpdate().first();
    if (atual.status !== 'ativo') return;
    for (const c of await trx('cobrancas').where({ plano_id: plano.id })) {
      // paga vale mais que qualquer outra via; senão, a via mais nova
      const vias = remoto.cobrancas.filter((x) => x.origem === c.origem_id).sort((a, b) => a.codigo - b.codigo);
      const via = vias.find((x) => x.status === 'PAID') || vias.at(-1);
      if (via) await trx('cobrancas').where({ id: c.id }).update(campos(via));
    }
    await trx('cobranca_planos').where({ id: plano.id }).update({ sincronizado_em: new Date() });
    const m = await trx('matriculas').where({ id }).forUpdate().first();
    const p1 = await trx('cobrancas').where({ plano_id: plano.id, numero: 1 }).first();
    const paga = p1.status === 'PAID';
    const ultimo = (await trx('matricula_eventos').where({ matricula_id: id }).whereIn('tipo', ['parcela_confirmada', 'parcela_desfeita']).orderBy('id', 'desc').first())?.tipo;
    if (paga && (!m.parcela1_confirmada_em || ultimo === 'parcela_desfeita')) {
      await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: new Date(), parcela1_confirmada_por: null, updated_at: new Date() });
      await evento(trx, id, 'parcela_confirmada', '1ª parcela paga', `${brl(p1.valor_pago ?? p1.valor)} confirmados pela Kedu.`, null);
    } else if (!paga && m.parcela1_confirmada_em && ultimo !== 'parcela_desfeita') {
      // estorno ou baixa desfeita: antes de efetivar, a confirmação cai; depois, fica só o alerta (cancelar matrícula é decisão da escola)
      if (m.status !== 'ativa') await trx('matriculas').where({ id }).update({ parcela1_confirmada_em: null, updated_at: new Date() });
      await evento(trx, id, 'parcela_desfeita', 'Pagamento da 1ª parcela desfeito', 'A Kedu informou que o pagamento não vale mais.', usuarioId);
    }
  });
  await encerrarCartoes(plano.id, (q) => q.where({ status: 'PAID' }));
}

/* ---------- cartão ---------- */
const ABERTAS = ['PENDING', 'OVERDUE', 'EXPIRED', 'AWAITING_REGISTRATION'];
const semCartao = { cartao_ref: null, cartao_cobranca: null, cartao_url: null, cartao_expira: null };

/** Fecha o link de cartão que sobrou aberto, para ninguém pagar duas vezes. Se falhar, a próxima consulta tenta de novo. */
async function encerrarCartoes(planoId, filtro = (q) => q) {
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
  const url = await kedu.enderecoBoleto(c.ref_id);
  if (!/^https:\/\//.test(url)) throw new HttpError(502, 'A Kedu devolveu um endereço de boleto inválido.');
  return url;
}

export async function recebidoNaEscola(id, cobrancaId, b, usuarioId) {
  if (!Object.hasOwn(kedu.FORMAS_NA_ESCOLA, b.forma || '')) throw new HttpError(400, 'Escolha a forma do recebimento.');
  const data = b.data || hoje();
  if (!ehData(data) || data > hoje()) throw new HttpError(400, 'Data do recebimento inválida.');
  const nota = String(b.motivo || '').trim();
  if (nota.length < 5) throw new HttpError(400, 'Explique por que o pagamento foi recebido na escola.');
  await sincronizar(id, usuarioId);
  await comTrava(id, async () => {
    const { c } = await exigeCobranca(id, cobrancaId);
    if (!['PENDING', 'OVERDUE', 'EXPIRED', 'AWAITING_REGISTRATION'].includes(c.status)) throw new HttpError(409, 'Esta parcela não está em aberto.');
    await kedu.baixaManual({ ref: c.ref_id, valor: Number(c.valor), data, forma: b.forma, nota: nota.slice(0, 200) });
    await evento(db, id, 'recebido_escola', `Parcela ${c.numero} recebida na escola`, nota.slice(0, 300), usuarioId);
  });
  await sincronizar(id, usuarioId);
}

/* ---------- link da família ---------- */
/** 1ª parcela, do jeito que a família pode ver. Só existe depois do contrato assinado. */
export async function paraFamilia(id) {
  if (!kedu.pronta()) return null;
  const p = await planoVivo(id);
  const c = p?.status === 'ativo' ? await db('cobrancas').where({ plano_id: p.id, numero: 1 }).first() : null;
  return {
    teste: kedu.ambiente() !== 'producao', cartao: config.kedu.cartao,
    parcela: c ? { valor: Number(c.valor), vencimento: c.vencimento, aberta: ABERTAS.includes(c.status), registrando: c.status === 'AWAITING_REGISTRATION', pix: c.pix, linha_digitavel: c.linha_digitavel } : null,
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
