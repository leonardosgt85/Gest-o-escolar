// Pagamentos da Kedu: recebe os avisos, recupera os que se perderam e confere tudo de madrugada.
// O aviso só diz qual cobrança mudou. A situação vem sempre de uma consulta à Kedu.
import { db } from '../db.js';
import { HttpError } from '../util.js';
import * as kedu from '../integracoes/kedu/index.js';
import { sincronizar } from './cobrancasService.js';

const INTERVALOS_MIN = [1, 5, 15, 60, 180];
const DIAS_RECUPERAR = 7;
const HORA_CONFERENCIA = 2; // madrugada; com o servidor desligado, roda quando ele voltar
const DIAS_PAGAS = 30;
const POR_RODADA = 100;
const STATUS = { PAID: 'paga', PENDING: 'em aberto', OVERDUE: 'vencida', EXPIRED: 'vencida', AWAITING_REGISTRATION: 'em registro', AWAITING_GENERATION: 'em geração', PARTIALLY_PAID: 'paga em parte', REFUNDED: 'estornada', CANCELED: 'cancelada', AWAITING_CANCELLATION: 'em cancelamento', UNDER_NEGOTIATION: 'em acordo', NEGOTIATION_COMPLETED: 'renegociada' };
const emMinutos = (n) => new Date(Date.now() + n * 60_000);
const agoraAqui = () => { const [dia, hora] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).split(' '); return { dia, hora: Number(hora.slice(0, 2)) }; };

/* ---------- sincronizar e dizer o que mudou ---------- */
const parcelas = (id) => db('cobrancas as c').join('cobranca_planos as p', 'p.id', 'c.plano_id').where({ 'p.matricula_id': id, 'p.status': 'ativo' }).orderBy('c.numero').select('c.id', 'c.numero', 'c.status', 'c.vencimento', 'c.segunda_via');
async function atualizar(id) {
  const antes = new Map((await parcelas(id)).map((c) => [c.id, c]));
  await sincronizar(id, null);
  return (await parcelas(id)).flatMap((c) => {
    const a = antes.get(c.id);
    if (!a) return [];
    if (STATUS[a.status] !== STATUS[c.status]) return [`Parcela ${c.numero}: ${STATUS[a.status] || a.status} → ${STATUS[c.status] || c.status}`];
    if (c.segunda_via && a.segunda_via !== c.segunda_via) return [`Parcela ${c.numero}: 2ª via com vencimento em ${c.segunda_via.split('-').reverse().join('/')}`];
    return a.vencimento !== c.vencimento ? [`Parcela ${c.numero}: novo vencimento em ${c.vencimento.split('-').reverse().join('/')}`] : [];
  });
}

/* ---------- avisos ---------- */
const donas = ({ refs, codigos }) => (refs.length || codigos.length ? db('cobrancas as c').join('cobranca_planos as p', 'p.id', 'c.plano_id').where({ 'p.status': 'ativo', 'p.ambiente': kedu.ambiente() })
  .where((w) => w.whereIn('c.ref_id', refs).orWhereIn('c.origem_id', codigos)).distinct('p.matricula_id').pluck('p.matricula_id') : []);

/** Cada aviso fica registrado antes de ser tratado: se o servidor cair no meio, a rotina continua. */
export async function receber(corpo, { origem = 'aviso', eventoId = null, tipo } = {}) {
  const a = kedu.deAviso(corpo);
  const ids = await donas(a);
  const base = { origem, tipo: String(tipo || a.tipo || '').slice(0, 60) || null, refs: JSON.stringify(a.refs.slice(0, 20)) };
  if (!ids.length) {
    await db('kedu_avisos').insert({ ...base, evento_id: eventoId, resultado: 'ignorado', detalhe: a.refs.length || a.codigos.length ? 'A cobrança citada não é deste sistema.' : 'O aviso não cita nenhuma cobrança.' }).onConflict('evento_id').ignore();
    return 0;
  }
  for (const [i, matriculaId] of ids.entries()) {
    const [linha] = await db('kedu_avisos').insert({ ...base, evento_id: i ? null : eventoId, matricula_id: matriculaId, resultado: 'pendente', proxima_em: emMinutos(2) }).onConflict('evento_id').ignore().returning('*');
    if (linha) await tratar(linha);
  }
  return ids.length;
}
async function tratar(linha) {
  try {
    const mudou = await atualizar(linha.matricula_id);
    await db('kedu_avisos').where({ id: linha.id }).update({ resultado: 'processado', proxima_em: null, tentativas: linha.tentativas + 1, detalhe: (mudou.join('. ') || 'Já estava atualizado.').slice(0, 300) });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('aviso da Kedu', linha.id, e.message);
    const n = linha.tentativas + 1;
    const desiste = n >= INTERVALOS_MIN.length + 1;
    await db('kedu_avisos').where({ id: linha.id }).update({ resultado: desiste ? 'falhou' : 'pendente', tentativas: n, proxima_em: desiste ? null : emMinutos(INTERVALOS_MIN[n - 1]), detalhe: (e instanceof HttpError ? e.message : 'Erro inesperado.').slice(0, 300) });
  }
}
async function tratarPendentes() {
  for (const l of await db('kedu_avisos').where({ resultado: 'pendente' }).where('proxima_em', '<=', new Date()).orderBy('id').limit(50)) await tratar(l);
}

/* ---------- avisos perdidos ---------- */
let ultimaBusca = 0;
/** A Kedu guarda os avisos que não conseguiu entregar. De hora em hora, busca e trata os que ainda não vimos. */
export async function recuperarPerdidos({ agora = false } = {}) {
  if (!agora && Date.now() - ultimaBusca < 60 * 60_000) return 0;
  ultimaBusca = Date.now();
  const l = await kedu.avisosNaoEntregues(new Date(Date.now() - DIAS_RECUPERAR * 864e5).toISOString());
  if (!l.length) return 0;
  const vistos = new Set(await db('kedu_avisos').whereIn('evento_id', l.map((x) => x.id)).pluck('evento_id'));
  const novos = l.filter((x) => !vistos.has(x.id));
  for (const x of novos) await receber(x.corpo, { origem: 'recuperado', eventoId: x.id, tipo: x.tipo });
  return novos.length;
}

/* ---------- conferência ---------- */
const abertaAgora = () => db('kedu_conferencias').where({ ambiente: kedu.ambiente() }).whereNull('terminada_em').orderBy('id', 'desc').first();
const paraConferir = (conf) => db('cobranca_planos as p').join('matriculas as m', 'm.id', 'p.matricula_id').where({ 'p.status': 'ativo', 'p.ambiente': conf.ambiente }).whereNotIn('m.status', ['cancelada', 'transferida'])
  .where((q) => q.whereNull('p.sincronizado_em').orWhere('p.sincronizado_em', '<', conf.iniciada_em))
  .whereExists(db('cobrancas as c').whereRaw('c.plano_id = p.id').where((w) => w.whereNotIn('c.status', ['PAID', 'CANCELED', 'REFUNDED', 'NEGOTIATION_COMPLETED']).orWhere('c.pago_em', '>=', db.raw(`(now() - interval '${DIAS_PAGAS} days')::date`))))
  .modify((q) => { if (conf.falhas.length) q.whereNotIn('m.id', conf.falhas); }).orderByRaw('p.sincronizado_em nulls first');

async function abrir(usuarioId = null) {
  return (await db('kedu_conferencias').insert({ dia: agoraAqui().dia, ambiente: kedu.ambiente(), usuario_id: usuarioId }).returning('*'))[0];
}
let conferindo = false;
/** Confere um lote. Devolve false quando a Kedu está fora do ar: a próxima rodada continua de onde parou. */
async function andar(conf, limite) {
  if (conferindo) return false;
  conferindo = true;
  try {
    const ids = await paraConferir(conf).limit(limite).pluck('m.id');
    for (const id of ids) {
      try {
        const mudou = await atualizar(id);
        await db('kedu_conferencias').where({ id: conf.id }).update({ conferidas: db.raw('conferidas + 1'), corrigidas: db.raw('corrigidas + ?', [mudou.length]) });
        if (mudou.length) await db('kedu_avisos').insert({ origem: 'conferencia', matricula_id: id, resultado: 'processado', tentativas: 1, detalhe: mudou.join('. ').slice(0, 300) });
      } catch (e) {
        if (e.temporario) return false;
        console.error('conferência da Kedu', id, e.message);
        conf.falhas.push(id);
        await db('kedu_conferencias').where({ id: conf.id }).update({ falhas: JSON.stringify(conf.falhas) });
      }
    }
    if (ids.length < limite) await db('kedu_conferencias').where({ id: conf.id }).update({ terminada_em: new Date() });
    return true;
  } finally { conferindo = false; }
}
async function deMadrugada() {
  let conf = await abertaAgora();
  if (!conf) {
    const { dia, hora } = agoraAqui();
    if (hora < HORA_CONFERENCIA || await db('kedu_conferencias').where({ dia, ambiente: kedu.ambiente() }).whereNull('usuario_id').first('id')) return;
    conf = await abrir();
  }
  await andar(conf, POR_RODADA);
}
/** Botão "Conferir agora": responde logo e segue em segundo plano. */
export async function conferirAgora(usuarioId) {
  kedu.exigeConfigurada();
  const conf = (await abertaAgora()) || (await abrir(usuarioId));
  setImmediate(async () => {
    try {
      await recuperarPerdidos({ agora: true }).catch((e) => console.error('avisos perdidos', e.message)); // a conferência pega o que faltar
      while (await andar(conf, POR_RODADA)) if ((await db('kedu_conferencias').where({ id: conf.id }).first()).terminada_em) break;
    } catch (e) { console.error('conferência da Kedu', e.message); }
  });
}

/** Rotina de 5 minutos. Cada parte falha sozinha, sem parar as outras. */
export async function rotinaPagamentos() {
  if (!kedu.pronta()) return;
  for (const [nome, fn] of [['avisos pendentes', tratarPendentes], ['avisos perdidos', recuperarPerdidos], ['conferência', deMadrugada]]) await fn().catch((e) => console.error(`Kedu, ${nome}:`, e.message));
  await db('kedu_avisos').where('created_at', '<', new Date(Date.now() - 365 * 864e5)).del();
}

/* ---------- tela ---------- */
export async function historico({ busca, origem }) {
  const q = db('kedu_avisos as v').leftJoin('matriculas as m', 'm.id', 'v.matricula_id').leftJoin('alunos as a', 'a.id', 'm.aluno_id').orderBy('v.id', 'desc').limit(200)
    .select('v.id', 'v.origem', 'v.tipo', 'v.resultado', 'v.detalhe', 'v.created_at as em', 'v.proxima_em', 'v.matricula_id', 'm.ano', 'a.nome_completo as aluno');
  if (['aviso', 'recuperado', 'conferencia'].includes(origem)) q.where({ 'v.origem': origem });
  const t = String(busca || '').trim().slice(0, 80);
  if (t) q.whereILike('a.nome_completo', `%${t.replace(/[\\%_]/g, '\\$&')}%`);
  const conf = await db('kedu_conferencias as c').leftJoin('usuarios as u', 'u.id', 'c.usuario_id').where({ 'c.ambiente': kedu.ambiente() }).orderBy('c.id', 'desc').first('c.*', 'u.nome_completo as por');
  const ultimo = await db('kedu_avisos').where({ origem: 'aviso' }).max('created_at as em').first();
  return {
    ligada: kedu.pronta(), ultimo_aviso: ultimo.em, itens: await q,
    conferencia: conf ? { iniciada_em: conf.iniciada_em, terminada_em: conf.terminada_em, conferidas: conf.conferidas, corrigidas: conf.corrigidas, falhas: conf.falhas.length, por: conf.por } : null,
  };
}
