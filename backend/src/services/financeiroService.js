// Financeiro: importa as cobranças e o repasse da Kedu e monta os relatórios. Nada é alterado na Kedu.
import { db } from '../db.js';
import { HttpError, semAcento } from '../util.js';
import * as kedu from '../integracoes/kedu/index.js';
import { somaDiasUteis } from './diasUteis.js';

const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const soma = (l, f) => r2(l.reduce((s, x) => s + f(x), 0));
const amb = () => kedu.ambiente();
const anoValido = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 2000 || n > 2100) throw new HttpError(400, 'Informe um ano válido.'); return n; };

/* ---------- importação ---------- */
let rodando = null; // id da importação em andamento neste servidor
async function anosParaImportar(pedido) {
  const [ativos, antes] = await Promise.all([db('anos_letivos').where({ ativo: true }).pluck('ano'), db('kedu_repasses').where({ ambiente: amb() }).pluck('ano')]);
  return [...new Set([Number(hoje().slice(0, 4)), ...ativos, ...antes, ...(pedido ? [pedido] : [])])].sort((a, b) => a - b);
}
/** Lê tudo primeiro e só então troca a cópia, de uma vez: se a Kedu falhar no meio, vale a anterior. */
async function executar(imp) {
  const lidos = new Map();
  for (const ano of imp.anos) for (const t of await kedu.titulos({ de: `${ano}-01-01`, ate: `${ano}-12-31` })) lidos.set(t.kedu_id, t);
  // em aberto de anos anteriores, que a escola não abriu aqui
  for (const t of await kedu.titulos({ ate: hoje(), status: kedu.EM_ABERTO })) lidos.set(t.kedu_id, t);
  const repasses = [];
  for (const ano of imp.anos) {
    try { repasses.push({ ano, linhas: await kedu.repasseDoAno(ano), erro: null }); } catch (e) { repasses.push({ ano, linhas: [], erro: e.message.slice(0, 500) }); }
  }
  const corta = (v, n) => (v ? String(v).slice(0, n) : null);
  const linhas = [...lidos.values()].filter((t) => t.vencimento && t.valor !== null).map((t) => ({ ...t, ambiente: amb(), descricao: corta(t.descricao, 200), responsavel: corta(t.responsavel, 200), aluno: corta(t.aluno, 200), serie: corta(t.serie, 80), turma: corta(t.turma, 80) }));
  await db.transaction(async (trx) => {
    await trx('kedu_titulos').where({ ambiente: amb() }).del();
    if (linhas.length) await trx.batchInsert('kedu_titulos', linhas, 500);
    for (const r of repasses) {
      const q = trx('kedu_repasses').insert({ ambiente: amb(), ano: r.ano, linhas: JSON.stringify(r.linhas), erro: r.erro, em: new Date() }).onConflict(['ambiente', 'ano']);
      await (r.erro ? q.merge(['erro']) : q.merge()); // falhou agora: mantém os valores anteriores e avisa
    }
    await trx('kedu_importacoes').where({ id: imp.id }).update({ terminada_em: new Date(), titulos: linhas.length });
  });
}
async function comecar(usuarioId, ano) {
  if (rodando) return null;
  rodando = -1; // reserva a vez antes de falar com o banco
  try {
    const anos = await anosParaImportar(ano);
    const [imp] = await db('kedu_importacoes').insert({ ambiente: amb(), usuario_id: usuarioId, anos: JSON.stringify(anos) }).returning('*');
    rodando = imp.id;
    return imp;
  } catch (e) { rodando = null; throw e; }
}
async function rodar(imp) {
  try { await executar(imp); } catch (e) {
    console.error('Relatórios da Kedu:', e.message);
    await db('kedu_importacoes').where({ id: imp.id }).update({ terminada_em: new Date(), erro: e instanceof HttpError ? e.message.slice(0, 500) : 'Erro inesperado ao importar. Veja o log do servidor.' });
  } finally { rodando = null; }
}
/** Botão "Atualizar": responde logo; a tela acompanha pelo estado. */
export async function importar(usuarioId, ano) {
  kedu.exigeConfigurada();
  const imp = await comecar(usuarioId, ano ? anoValido(ano) : null);
  if (imp) void rodar(imp).catch((e) => console.error('Relatórios da Kedu:', e.message));
  return estado();
}
/** Uma vez por dia, de madrugada. Falhou: tenta de novo depois de uma hora. */
export async function importarDeMadrugada() {
  if (!kedu.pronta() || rodando) return;
  const [dia, hora] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Cuiaba', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).split(' ');
  if (Number(hora.slice(0, 2)) < 3) return;
  const u = await db('kedu_importacoes').where({ ambiente: amb() }).orderBy('id', 'desc').first('iniciada_em', 'erro', 'terminada_em', db.raw("to_char(iniciada_em at time zone 'America/Cuiaba', 'YYYY-MM-DD') as dia"));
  if (u && ((u.dia === dia && u.terminada_em && !u.erro) || Date.now() - new Date(u.iniciada_em) < 60 * 60_000)) return;
  const imp = await comecar(null, null);
  if (imp) await rodar(imp);
  await db('kedu_importacoes').where('iniciada_em', '<', new Date(Date.now() - 180 * 864e5)).del();
}
export async function estado() {
  const l = () => db('kedu_importacoes as i').leftJoin('usuarios as u', 'u.id', 'i.usuario_id').where({ 'i.ambiente': amb() }).orderBy('i.id', 'desc').select('i.id', 'i.erro', 'i.titulos', 'i.iniciada_em', 'i.terminada_em', 'u.nome_completo as por');
  const [ultima, boa] = await Promise.all([l().first(), l().whereNotNull('i.terminada_em').whereNull('i.erro').first()]);
  const parou = ultima && !ultima.terminada_em && ultima.id !== rodando; // o servidor reiniciou no meio
  return { ligada: kedu.pronta(), sandbox: amb() !== 'producao', andando: !!rodando, em: boa?.terminada_em || null, por: boa?.por || null, titulos: boa?.titulos ?? null, erro: rodando ? null : parou ? 'A última atualização foi interrompida. Clique em Atualizar.' : ultima?.erro || null };
}

/* ---------- leitura ---------- */
// O banco leva até 2 dias úteis para avisar: antes disso, a parcela vencida ainda conta como a receber.
const ENCERRADOS = { CANCELED: 'cancelado', AWAITING_CANCELLATION: 'cancelado', NEGOTIATION_COMPLETED: 'cancelado', REFUNDED: 'estornado', PAID: 'recebido' };
/** Situação para a escola: recebido, a_receber, vencido, cancelado ou estornado. `nota` explica por que uma vencida não deve ser cobrada. */
export function classificar(t, dia) {
  const fechado = ENCERRADOS[t.status];
  if (fechado) return { situacao: fechado, nota: null };
  if (somaDiasUteis(t.vencimento, 2) >= dia) return { situacao: 'a_receber', nota: null };
  if (t.na_escola) return { situacao: 'a_receber', nota: 'Recebida na escola. A baixa na Kedu está a caminho.' };
  if (t.comprovante) return { situacao: 'a_receber', nota: 'Com comprovante de pagamento em análise.' };
  if (t.status === 'UNDER_NEGOTIATION') return { situacao: 'a_receber', nota: 'Acordo em andamento na Kedu.' };
  if (t.status.startsWith('AWAITING')) return { situacao: 'a_receber', nota: 'A Kedu não terminou de gerar o boleto.' };
  return { situacao: 'vencido', nota: null };
}
async function ler(filtrar) {
  const dia = hoje();
  const l = await filtrar(db('kedu_titulos as k').where({ 'k.ambiente': amb() }))
    .leftJoin('cobrancas as c', 'c.ref_id', 'k.ref_id').leftJoin('cobranca_planos as p', 'p.id', 'c.plano_id').leftJoin('matriculas as m', 'm.id', 'p.matricula_id').leftJoin('pessoas as r', 'r.id', 'm.responsavel_id')
    .orderBy('k.vencimento').orderBy('k.kedu_id')
    .select('k.*', 'c.numero', 'm.id as matricula_id', 'm.serie as serie_aqui', 'r.ddd', 'r.celular',
      db.raw("exists (select 1 from recebimentos_escola x where x.cobranca_id = c.id and x.situacao <> 'cancelada') as na_escola"),
      db.raw("exists (select 1 from comprovantes_pagamento x where x.cobranca_id = c.id and x.situacao <> 'recusado') as comprovante"));
  return l.map((t) => {
    const valor = Number(t.valor); const pago = Number(t.pago || 0); const { situacao, nota } = classificar(t, dia);
    const atualizado = t.atualizado === null ? null : Number(t.atualizado);
    const recebido = situacao === 'recebido' ? (t.pago === null ? valor : pago) : ['cancelado', 'estornado'].includes(situacao) ? 0 : pago; // pagamento parcial conta o que entrou
    const resta = r2(Math.max(valor - pago, 0));
    // a vencer: já com o desconto de pontualidade; vencida: valor cheio, sem juros (o corrigido vai à parte)
    const aberto = situacao === 'vencido' ? resta : situacao === 'a_receber' ? (atualizado !== null && !pago && atualizado > 0 && atualizado < resta ? atualizado : resta) : 0;
    return { id: t.kedu_id, status: t.status, situacao, nota, valor, recebido, aberto, corrigido: situacao === 'vencido' && atualizado !== null && atualizado >= resta ? atualizado : null, vencimento: t.vencimento, pago_em: t.pago_em, forma: t.forma, descricao: t.descricao, numero: t.numero, aluno: t.aluno, serie: t.serie_aqui || t.serie, turma: t.turma, responsavel: t.responsavel, chave: t.responsavel_kedu || t.responsavel || `t${t.kedu_id}`, matricula_id: t.matricula_id, fone: t.celular ? `${t.ddd ? `(${t.ddd}) ` : ''}${t.celular}` : null };
  });
}
const doAno = (ano) => ler((q) => q.whereBetween('k.vencimento', [`${ano}-01-01`, `${ano}-12-31`]));
const totais = (l) => { const recebido = soma(l, (t) => t.recebido); const a_receber = soma(l, (t) => (t.situacao === 'a_receber' ? t.aberto : 0)); const vencido = soma(l, (t) => (t.situacao === 'vencido' ? t.aberto : 0)); return { recebido, a_receber, vencido, total: r2(recebido + a_receber + vencido), parcelas: l.filter((t) => !['cancelado', 'estornado'].includes(t.situacao)).length }; };
const agrupar = (l, f) => { const m = new Map(); for (const t of l) { const k = f(t); if (!m.has(k)) m.set(k, []); m.get(k).push(t); } return m; };
const contem = (t, busca) => { const b = semAcento(String(busca || '')).trim().slice(0, 80); return !b || semAcento(`${t.aluno || ''} ${t.responsavel || ''}`).includes(b); };

const anosComParcela = async () => (await db('kedu_titulos').where({ ambiente: amb() }).distinct(db.raw('extract(year from vencimento)::int as ano'))).map((x) => x.ano).sort((a, b) => a - b);
export const anos = async () => [...new Set([...(await anosParaImportar(null)), ...(await anosComParcela())])].sort((a, b) => b - a);
const SEM_SERIE = 'Sem série informada';
export async function resumo(anoPedido) {
  const ano = anoValido(anoPedido); const l = await doAno(ano); const vivos = l.filter((t) => !['cancelado', 'estornado'].includes(t.situacao));
  const meses = Array.from({ length: 12 }, (_, i) => ({ mes: i + 1, ...totais(vivos.filter((t) => Number(t.vencimento.slice(5, 7)) === i + 1)) }));
  const t = totais(vivos);
  const pagos = l.filter((x) => x.situacao === 'recebido');
  return {
    ano, anos: await anos(), com_parcela: await anosComParcela(), ...t, meses,
    ja_vencia: r2(t.vencido + soma(vivos.filter((x) => x.vencimento <= hoje()), (x) => x.recebido)), // base do percentual: só o que já venceu
    descontos: soma(pagos, (x) => Math.max(x.valor - x.recebido, 0)),
    series: [...agrupar(vivos, (x) => x.serie || SEM_SERIE)].map(([serie, x]) => ({ serie, ...totais(x) })).sort((a, b) => a.serie.localeCompare(b.serie, 'pt-BR', { numeric: true })),
    formas: [...agrupar(pagos, (x) => x.forma || '')].map(([forma, x]) => ({ forma, parcelas: x.length, valor: soma(x, (y) => y.recebido) })).sort((a, b) => b.valor - a.valor),
    fora: { cancelados: l.filter((x) => x.situacao === 'cancelado').length, estornados: l.filter((x) => x.situacao === 'estornado').length },
  };
}
export async function listaTitulos({ ano, mes, situacao, serie, busca }) {
  let l = await doAno(anoValido(ano));
  if (mes) l = l.filter((t) => Number(t.vencimento.slice(5, 7)) === Number(mes));
  l = l.filter((t) => (situacao ? t.situacao === situacao : !['cancelado', 'estornado'].includes(t.situacao)));
  if (serie) l = l.filter((t) => (t.serie || SEM_SERIE) === serie);
  return l.filter((t) => contem(t, busca));
}
export async function titulosPagina(filtros) {
  const l = await listaTitulos(filtros); const por = 50; const pagina = Math.max(1, Number(filtros.pagina) || 1);
  return { total: l.length, porPagina: por, pagina, recebido: soma(l, (t) => t.recebido), aberto: soma(l, (t) => t.aberto), itens: l.slice((pagina - 1) * por, pagina * por) };
}

const FAIXAS = [['ate30', 0, 30], ['de31a60', 31, 60], ['de61a90', 61, 90], ['mais90', 91, Infinity]];
const diasDe = (venc, dia) => Math.round((Date.parse(dia) - Date.parse(venc)) / 864e5);
/** Todos os anos, por família: quem paga é o responsável, mesmo com vários filhos. */
export async function inadimplencia({ busca, faixa } = {}) {
  const dia = hoje();
  const l = await ler((q) => q.whereIn('k.status', kedu.EM_ABERTO).where('k.vencimento', '<=', dia));
  const vencidas = l.filter((t) => t.situacao === 'vencido').map((t) => ({ ...t, dias: diasDe(t.vencimento, dia) }));
  const familias = [...agrupar(vencidas, (t) => t.chave)].map(([chave, p]) => ({
    chave: String(chave), responsavel: p[0].responsavel || 'Responsável não informado', fone: p.find((t) => t.fone)?.fone || null, alunos: [...new Set(p.map((t) => t.aluno).filter(Boolean))], series: [...new Set(p.map((t) => t.serie).filter(Boolean))],
    parcelas: p.map(({ id, aluno, numero, descricao, vencimento, dias, aberto, corrigido, matricula_id }) => ({ id, aluno, numero, descricao, vencimento, dias, aberto, corrigido, matricula_id })), total: soma(p, (t) => t.aberto), corrigido: p.every((t) => t.corrigido !== null) ? soma(p, (t) => t.corrigido) : null, dias: Math.max(...p.map((t) => t.dias)), desde: p[0].vencimento,
  })).sort((a, b) => b.total - a.total);
  const na = (f, x) => { const [, de, ate] = FAIXAS.find(([k]) => k === f); return x.dias >= de && x.dias <= ate; };
  const filtradas = familias.filter((f) => (!FAIXAS.some(([k]) => k === faixa) || na(faixa, f)) && f.parcelas.some((p) => contem({ aluno: p.aluno, responsavel: f.responsavel }, busca)));
  return {
    familias: familias.length, parcelas: vencidas.length, total: soma(vencidas, (t) => t.aberto), corrigido: vencidas.length && vencidas.every((t) => t.corrigido !== null) ? soma(vencidas, (t) => t.corrigido) : null,
    faixas: FAIXAS.map(([k]) => { const f = familias.filter((x) => na(k, x)); return { faixa: k, familias: f.length, total: soma(f, (x) => x.total) }; }),
    itens: filtradas,
    fora: l.filter((t) => t.nota).map(({ id, aluno, responsavel, vencimento, aberto, nota, matricula_id }) => ({ id, aluno, responsavel, vencimento, aberto, nota, matricula_id })),
    compensando: l.filter((t) => t.situacao === 'a_receber' && !t.nota && t.vencimento < dia).length,
  };
}
export async function repasse(anoPedido) {
  const ano = anoValido(anoPedido); const r = await db('kedu_repasses').where({ ambiente: amb(), ano }).first();
  return { ano, anos: await anos(), linhas: r?.linhas || [], erro: r?.erro || null, importado: !!r };
}

/* ---------- planilha ---------- */
export const NOME = { recebido: 'Recebida', a_receber: 'A receber', vencido: 'Vencida', cancelado: 'Cancelada', estornado: 'Estornada' };
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const celula = (v) => {
  if (typeof v === 'number') return v.toFixed(2).replace('.', ',');
  let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // texto vindo de fora não vira fórmula no Excel
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV que o Excel em português abre direto: ponto e vírgula, vírgula decimal e acentos. */
export const csv = (cab, linhas) => `\uFEFF${[cab, ...linhas].map((l) => l.map(celula).join(';')).join('\r\n')}\r\n`;
export const titulosCsv = async (f) => csv(['Aluno', 'Série', 'Responsável', 'Parcela', 'Vencimento', 'Situação', 'Valor', 'Recebido', 'Em aberto', 'Pago em', 'Observação'],
  (await listaTitulos(f)).map((t) => [t.aluno, t.serie, t.responsavel, t.numero ? `${t.numero}ª` : t.descricao, br(t.vencimento), NOME[t.situacao], t.valor, t.recebido, t.aberto, br(t.pago_em), t.nota]));
export const inadimplenciaCsv = async (f) => csv(['Responsável', 'Telefone', 'Aluno', 'Parcela', 'Vencimento', 'Dias em atraso', 'Valor sem juros', 'Com juros e multa'],
  (await inadimplencia(f)).itens.flatMap((x) => x.parcelas.map((p) => [x.responsavel, x.fone, p.aluno, p.numero ? `${p.numero}ª` : p.descricao, br(p.vencimento), String(p.dias), p.aberto, p.corrigido ?? ''])));
