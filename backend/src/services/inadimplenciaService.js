// Inadimplentes: a lista da escola, a validação de cada parcela na Kedu e os débitos do responsável na rematrícula.
import { db } from '../db.js';
import { HttpError, cpfValido, likeSeguro, semAcento, semAcentoSql, soDigitos } from '../util.js';
import * as kedu from '../integracoes/kedu/index.js';
import { sincronizar } from './cobrancasService.js';
import { carregar } from './documentosService.js';
import { somaDiasUteis } from './diasUteis.js';

export const HORAS_VALIDADE = 24; // depois disso, valida de novo antes de falar com a família
const ABERTAS = ['PENDING', 'OVERDUE', 'EXPIRED'];
const SEM_REGISTRO = ['AWAITING_REGISTRATION', 'AWAITING_GENERATION'];
// vencida para nós, mas a situação na Kedu não permite cobrar
const DIVERGE = {
  AWAITING_REGISTRATION: 'A Kedu não terminou de registrar o boleto: a família pode não ter conseguido pagar.',
  AWAITING_GENERATION: 'A Kedu não terminou de gerar o boleto: a família pode não ter conseguido pagar.',
  CANCELED: 'A parcela foi cancelada direto na Kedu.', AWAITING_CANCELLATION: 'A parcela está sendo cancelada na Kedu.',
  UNDER_NEGOTIATION: 'Há um acordo em andamento na Kedu.', NEGOTIATION_COMPLETED: 'A parcela entrou em um acordo feito na Kedu.',
  REFUNDED: 'O pagamento foi estornado na Kedu.', PARTIALLY_PAID: 'A Kedu recebeu só uma parte do valor.',
};
const NA_ESCOLA = 'Recebida na escola, mas a Kedu ainda mostra vencida. Verifique a baixa.';
const NO_COMPROVANTE = 'Há comprovante de pagamento, mas a Kedu ainda mostra vencida. Verifique a baixa.';

const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const r2 = (n) => Math.round(n * 100) / 100;
const br = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');
// o banco leva até 2 dias úteis para avisar: só depois disso a parcela conta como atrasada
const limiteDe = (c) => (c.segunda_via > c.vencimento ? c.segunda_via : c.vencimento); // com 2ª via, vale o vencimento dela
const atrasada = (c) => somaDiasUteis(limiteDe(c), 2) < hoje();
const buscar = (q, texto) => { const t = String(texto || '').trim().slice(0, 80); if (t) q.whereRaw(`${semAcentoSql('a.nome_completo')} like ?`, [`%${likeSeguro(semAcento(t))}%`]); return q; };

const recebida = () => db('recebimentos_escola as r').whereRaw('r.cobranca_id = c.id').whereNot({ 'r.situacao': 'cancelada' });
const comprovante = () => db('comprovantes_pagamento as x').whereRaw('x.cobranca_id = c.id').whereNot({ 'x.situacao': 'recusado' });
const vencidas = () => db('cobrancas as c').join('cobranca_planos as p', 'p.id', 'c.plano_id').join('matriculas as m', 'm.id', 'p.matricula_id').join('alunos as a', 'a.id', 'm.aluno_id')
  .whereNull('a.excluido_em').where({ 'p.status': 'ativo', 'p.ambiente': kedu.ambiente() }).whereNotIn('m.status', ['cancelada', 'transferida']).whereRaw('greatest(c.vencimento, c.segunda_via) < ?', [hoje()]);
const devidas = () => vencidas().whereIn('c.status', ABERTAS).whereNotExists(recebida()).whereNotExists(comprovante());
const divergentes = () => vencidas().where((w) => w.whereIn('c.status', Object.keys(DIVERGE)).orWhere((x) => x.whereIn('c.status', ABERTAS).where((y) => y.whereExists(recebida()).orWhereExists(comprovante()))));
/** Vencidas que a rotina consulta sozinha a cada 6 horas. */
export const paraConsultar = () => vencidas().whereIn('c.status', [...ABERTAS, ...SEM_REGISTRO]).whereNotExists(recebida()).whereNotExists(comprovante());

const CAMPOS = ['c.id', 'c.numero', 'c.vencimento', 'c.segunda_via', 'c.valor', 'c.status', 'c.garantida', 'p.sincronizado_em', 'm.id as matricula_id', 'm.ano', 'm.serie', 'm.turno', 'a.id as aluno_id', 'a.nome_completo as aluno', 'r.nome as responsavel', 'r.ddd', 'r.celular'];
const ler = async (q, busca) => (await buscar(q, busca).leftJoin('pessoas as r', 'r.id', 'm.responsavel_id').orderBy('c.vencimento').orderBy('c.id').select(CAMPOS)).filter(atrasada);
async function ultimasValidacoes(ids) {
  if (!ids.length) return new Map();
  const l = await db('inadimplencia_validacoes as v').leftJoin('usuarios as u', 'u.id', 'v.usuario_id').whereIn('v.cobranca_id', ids).distinctOn('v.cobranca_id').orderBy([{ column: 'v.cobranca_id' }, { column: 'v.id', order: 'desc' }]).select('v.*', 'u.nome_completo as por');
  return new Map(l.map((v) => [v.cobranca_id, v]));
}
const cabecalho = (c) => ({ matricula_id: c.matricula_id, aluno_id: c.aluno_id, aluno: c.aluno, ano: c.ano, serie: c.serie, turno: c.turno, responsavel: c.responsavel, fone: c.celular ? `${c.ddd ? `(${c.ddd}) ` : ''}${c.celular}` : null });

export async function contarDivergencias() { return (await ler(divergentes())).length; }

export async function inadimplentes(busca) {
  const l = await ler(devidas(), busca);
  const val = await ultimasValidacoes(l.map((c) => c.id));
  const limite = Date.now() - HORAS_VALIDADE * 36e5;
  const por = new Map();
  for (const c of l) {
    const v = val.get(c.id);
    const valida = v?.resultado === 'confirmada' && new Date(v.created_at) > limite;
    const x = por.get(c.matricula_id) || { ...cabecalho(c), parcelas: [], total: 0, atualizado: 0, desde: c.vencimento, consultado_em: c.sincronizado_em, validacao: null };
    x.parcelas.push({ numero: c.numero, vencimento: c.vencimento, valor: Number(c.valor), garantida: c.garantida, validada: valida, atualizado: valida && v.valor_atualizado != null ? Number(v.valor_atualizado) : null });
    x.total = r2(x.total + Number(c.valor));
    if (v?.resultado === 'confirmada' && (!x.validacao || v.created_at < x.validacao.em)) x.validacao = { em: v.created_at, por: v.por }; // vale a mais antiga das parcelas
    por.set(c.matricula_id, x);
  }
  const itens = [...por.values()].map((x) => {
    const todas = x.parcelas.every((p) => p.validada);
    const comJuros = todas && x.parcelas.every((p) => p.atualizado != null);
    return { ...x, situacao: todas ? 'confirmada' : x.validacao ? 'refazer' : 'validar', atualizado: comJuros ? r2(x.parcelas.reduce((s, p) => s + p.atualizado, 0)) : null };
  }).sort((a, b) => a.desde.localeCompare(b.desde));
  return { horas: HORAS_VALIDADE, itens, alunos: new Set(itens.map((x) => x.aluno_id)).size, parcelas: l.length, total: r2(itens.reduce((s, x) => s + x.total, 0)), divergencias: await contarDivergencias() };
}

/** Vencidas para a escola que a Kedu trata de outro jeito: ninguém deve cobrar antes de resolver. */
export async function divergencias(busca) {
  const l = await ler(divergentes(), busca);
  const ids = l.map((c) => c.id);
  const comBaixa = new Set(ids.length ? await db('recebimentos_escola').whereIn('cobranca_id', ids).whereNot({ situacao: 'cancelada' }).pluck('cobranca_id') : []);
  return { itens: l.map((c) => {
    const baixa = ABERTAS.includes(c.status);
    return { ...cabecalho(c), id: c.id, numero: c.numero, vencimento: c.vencimento, valor: Number(c.valor), consultado_em: c.sincronizado_em, baixa, motivo: baixa ? (comBaixa.has(c.id) ? NA_ESCOLA : NO_COMPROVANTE) : DIVERGE[c.status] };
  }) };
}

/** Pergunta à Kedu, parcela por parcela, se as vencidas desta matrícula continuam devidas. */
export async function validar(matriculaId, usuarioId) {
  const antes = (await devidas().where({ 'm.id': matriculaId }).orderBy('c.numero').select('c.id', 'c.numero', 'c.vencimento', 'c.segunda_via')).filter(atrasada);
  if (!antes.length) throw new HttpError(409, 'Esta matrícula não tem mais parcela em atraso. Atualize a página.');
  await sincronizar(matriculaId, usuarioId); // se a Kedu não responder, para aqui e nada é registrado
  const agora = new Map((await db('cobrancas').whereIn('id', antes.map((c) => c.id))).map((c) => [c.id, c]));
  const parcelas = [];
  for (const { id, numero } of antes) {
    const c = agora.get(id);
    let resultado = 'confirmada'; let motivo = null; let atualizado = null;
    if (c.status === 'PAID') resultado = 'paga';
    else if (!ABERTAS.includes(c.status)) { resultado = 'divergente'; motivo = DIVERGE[c.status] || `Situação na Kedu: ${c.status}.`; }
    else if (!atrasada(c)) { resultado = 'divergente'; motivo = `A Kedu tem uma 2ª via com vencimento em ${br(limiteDe(c))}.`; }
    else { try { const v = await kedu.valorAtualizado(c.ref_id, hoje()); if (v >= Number(c.valor)) atualizado = v; } catch { /* sem o valor com juros, a confirmação continua valendo */ } }
    parcelas.push({ cobranca_id: id, numero, resultado, motivo, status_kedu: c.status, valor_atualizado: atualizado });
  }
  await db('inadimplencia_validacoes').insert(parcelas.map(({ numero: _n, ...p }) => ({ ...p, usuario_id: usuarioId })));
  return { parcelas: parcelas.map(({ cobranca_id: _c, status_kedu: _s, ...p }) => p) };
}

/* ---------- rematrícula ---------- */
const guardados = new Map(); // CPF → resposta da Kedu, por alguns minutos, para não consultar a cada passo da matrícula
const MINUTOS = 10;
async function debitosNaKedu(cpf, denovo) {
  const g = guardados.get(cpf);
  if (g && !denovo && Date.now() - g.em < MINUTOS * 60_000) return g;
  const n = { em: Date.now(), itens: await kedu.vencidasDoResponsavel(cpf, hoje()) };
  if (guardados.size > 500) guardados.clear();
  guardados.set(cpf, n);
  return n;
}
/** Parcelas vencidas do responsável na Kedu, de qualquer aluno e ano, fora as desta matrícula. Só avisa: quem decide é a escola. */
export async function debitosDaMatricula(id, { denovo = false } = {}) {
  const m = await db('matriculas').where({ id }).first();
  if (!m) throw new HttpError(404, 'Matrícula não encontrada.');
  const nada = { consultado: false, itens: [], total: 0 };
  if (!kedu.pronta() || ['ativa', 'cancelada', 'transferida', 'nao_renovou'].includes(m.status)) return nada;
  const p = (await carregar(m.aluno_id)).responsaveis[m.responsavel_chave];
  if (!cpfValido(p?.cpf)) return nada;
  try { kedu.exigeDadosFicticios(p); } catch { return nada; } // no sandbox, CPF de família real não sai daqui
  const { em, itens } = await debitosNaKedu(soDigitos(p.cpf), denovo);
  const refs = itens.map((x) => x.ref);
  const [desta, tratadas] = refs.length ? await Promise.all([
    db('cobrancas as c').join('cobranca_planos as q', 'q.id', 'c.plano_id').where({ 'q.matricula_id': id }).whereIn('c.ref_id', refs).pluck('c.ref_id'),
    db('cobrancas as c').whereIn('c.ref_id', refs).where((w) => w.whereExists(recebida()).orWhereExists(comprovante())).pluck('c.ref_id'), // já paga aqui: a baixa é que está a caminho
  ]) : [[], []];
  const fora = new Set([...desta, ...tratadas]);
  const l = itens.filter((x) => !fora.has(x.ref) && atrasada(x)).map((x) => ({ aluno: x.aluno, vencimento: x.vencimento, valor: x.valor, ano_anterior: Number(x.vencimento.slice(0, 4)) < m.ano }));
  return { consultado: true, em: new Date(em), responsavel: p.nome, itens: l, total: r2(l.reduce((s, x) => s + x.valor, 0)) };
}
