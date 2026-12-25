// Calendário escolar, bimestres, aulas previstas e carga horária (regras 1–10 do documento de implantação).
// As aulas previstas NÃO são gravadas: saem do calendário × grade ± ajustes, na hora.
// Datas sempre como texto 'AAAA-MM-DD' (o pg devolve DATE assim; ver db.js) e "hoje" no fuso America/Cuiaba.
import { db } from '../db.js';
import { HttpError } from '../util.js';

export const hojeIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });

/* ---------- datas (puro) ---------- */
const DIA_MS = 86400000;
const utc = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const isoDe = (ms) => new Date(ms).toISOString().slice(0, 10);
export const somaDias = (iso, n) => isoDe(utc(iso) + n * DIA_MS);
/** 1 = segunda … 7 = domingo */
export const diaSemana = (iso) => ((new Date(utc(iso)).getUTCDay() + 6) % 7) + 1;
export function* datasEntre(de, ate) { for (let t = utc(de), f = utc(ate); t <= f; t += DIA_MS) yield isoDe(t); }
export const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && isoDe(utc(v)) === v;
const exigeData = (v, rot = 'Data') => { if (!dataValida(v)) throw new HttpError(400, `${rot} inválida.`); return v; };
/** 'AAAA-MM' -> { de, ate } */
export function intervaloMes(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mes || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new HttpError(400, 'Mês inválido (AAAA-MM).');
  const a = Number(m[1]), n = Number(m[2]);
  return { de: `${m[1]}-${m[2]}-01`, ate: somaDias(n === 12 ? `${a + 1}-01-01` : `${a}-${String(n + 1).padStart(2, '0')}-01`, -1) };
}
const maior = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const menor = (a, b) => (!a ? b : !b ? a : a < b ? a : b);

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}
// Feriados móveis (dias em relação à Páscoa): Carnaval (−48, −47), Quarta de Cinzas (−46), Quinta e Sexta Santa (−3, −2), Corpus Christi (+60)
const MOVEIS = new Set([-48, -47, -46, -3, -2, 60]);
/** Leva uma data de feriado para outro ano: móveis acompanham a Páscoa; os fixos mantêm dia e mês. */
export function feriadoNoAno(iso, anoDestino) {
  const off = Math.round((utc(iso) - utc(pascoa(Number(iso.slice(0, 4))))) / DIA_MS);
  if (MOVEIS.has(off)) return somaDias(pascoa(anoDestino), off);
  const md = iso.slice(5);
  if (md === '02-29') return null;
  return `${anoDestino}-${md}`;
}

/* ---------- regras puras (testáveis sem banco) ---------- */

/** Regra 4: bimestre pelo mês (regra antiga do diário). */
export const bimestrePorMes = (iso) => { const m = Number(iso.slice(5, 7)); return m <= 4 ? 1 : m <= 7 ? 2 : m <= 9 ? 3 : 4; };

/**
 * Regra 4: completa o fim das fases. Fase sem fim vai até o dia antes da próxima; a última vai até `fimPadrao`.
 * Recebe as fases de UM nível (as da turma ou as do calendário).
 */
export function resolverFases(fases, fimPadrao) {
  const ord = [...fases].sort((a, b) => a.numero - b.numero || String(a.inicio).localeCompare(String(b.inicio)));
  return ord.map((f, i) => {
    const prox = ord[i + 1];
    const fim = f.fim || (prox ? somaDias(prox.inicio, -1) : fimPadrao || null);
    return { numero: f.numero, nome: f.nome || 'Bimestre', inicio: f.inicio, fim };
  });
}

/** Regra 4: bimestre de uma data dado o conjunto de fases já resolvido (turma tem prioridade sobre o calendário). */
export function bimestreDe(iso, { fasesTurma = [], fasesCalendario = [] } = {}) {
  for (const [lista, origem] of [[fasesTurma, 'turma'], [fasesCalendario, 'calendario']]) {
    if (!lista.length) continue;
    const f = lista.find((x) => iso >= x.inicio && (!x.fim || iso <= x.fim));
    if (f) return { numero: f.numero, origem };
    // antes da 1ª fase conta como a 1ª; depois da última, como a última
    if (iso < lista[0].inicio) return { numero: lista[0].numero, origem };
    const ult = lista[lista.length - 1];
    if (ult.fim && iso > ult.fim) return { numero: ult.numero, origem };
  }
  return { numero: bimestrePorMes(iso), origem: 'mes' };
}

/**
 * Regra 10: versão da grade válida numa data = a de maior vigente_desde <= data
 * (antes da primeira versão, vale a primeira). `versoes`: Map vigente_desde -> linhas.
 */
export function versaoDaGrade(versoes, iso) {
  const chaves = [...versoes.keys()].sort();
  if (!chaves.length) return [];
  let v = chaves[0];
  for (const k of chaves) if (k <= iso) v = k;
  return versoes.get(v);
}

/**
 * Regra 5: aulas previstas por data e disciplina.
 * dias: [{data, letivo}] já dentro do período da turma · versoes: Map(vigente -> [{dia_semana, aula, disciplina_id}])
 * matriz: [{disciplina_id, aulas_semana, dias_semana}] (usada só se não houver grade) · ajustes: [{data, tipo, disciplina_id, aula}]
 * Devolve Map(data -> Map(disciplina_id -> nº de aulas)). Sem grade, o nº por dia pode ser fracionado (aulas_semana ÷ dias).
 */
export function calcularPrevistas({ dias, versoes, matriz = [], ajustes = [], disciplinaId = null }) {
  const out = new Map();
  const add = (data, disc, n) => {
    if (disciplinaId && disc !== disciplinaId) return;
    if (!out.has(data)) out.set(data, new Map());
    const m = out.get(data);
    m.set(disc, (m.get(disc) || 0) + n);
  };
  const temGrade = versoes.size > 0;
  const ajPorData = new Map();
  for (const a of ajustes) { if (!ajPorData.has(a.data)) ajPorData.set(a.data, []); ajPorData.get(a.data).push(a); }
  for (const d of dias) {
    const aj = ajPorData.get(d.data) || [];
    if (d.letivo) {
      const cancelaDia = aj.some((a) => a.tipo === 'cancelada' && !a.disciplina_id && !a.aula);
      if (!cancelaDia) {
        const ds = diaSemana(d.data);
        if (temGrade) {
          for (const g of versaoDaGrade(versoes, d.data).filter((x) => x.dia_semana === ds)) {
            const cancelada = aj.some((a) => a.tipo === 'cancelada' && (a.aula ? a.aula === g.aula && (!a.disciplina_id || a.disciplina_id === g.disciplina_id) : a.disciplina_id === g.disciplina_id));
            if (!cancelada) add(d.data, g.disciplina_id, 1);
          }
        } else {
          for (const m of matriz) {
            const dsem = (m.dias_semana || []).map(Number);
            if (!dsem.includes(ds) || !m.aulas_semana) continue;
            if (aj.some((a) => a.tipo === 'cancelada' && a.disciplina_id === m.disciplina_id)) continue;
            add(d.data, m.disciplina_id, m.aulas_semana / dsem.length);
          }
        }
      }
    }
    for (const a of aj.filter((x) => x.tipo === 'extra')) add(d.data, a.disciplina_id, 1);
  }
  return out;
}

/** Regra 8: situação da C.H. a partir da projeção (dadas + previstas futuras). */
export function situacaoCH(meta, projecao, tolerancia = 10) {
  if (meta === null || meta === undefined || Number(meta) === 0) return 'sem_meta'; // C.H. zerada na matriz: revisar
  if (projecao < meta) return 'deficit';
  if (projecao > meta * (1 + tolerancia / 100)) return 'excesso';
  return 'ok';
}

/** Regra 3: dia gerado pela regra de sábado/domingo. */
export function legendaPadrao(iso, { sabado_letivo = false, domingo_letivo = false } = {}) {
  const ds = diaSemana(iso);
  if (ds === 6) return sabado_letivo ? { legenda: 'SL', letivo: true } : { legenda: 'S', letivo: false };
  if (ds === 7) return domingo_letivo ? { legenda: 'L', letivo: true } : { legenda: 'D', letivo: false };
  return { legenda: 'L', letivo: true };
}

/* ---------- configuração ---------- */
const CHAVE_CFG = 'calendario';
export const CFG_PADRAO = { bloquear_nao_letivo: true, tolerancia_excesso: 10 };
export async function config() {
  const r = await db('configuracoes').where({ chave: CHAVE_CFG }).first();
  return { ...CFG_PADRAO, ...(r?.valor || {}) };
}
export async function salvarConfig(b, usuarioId) {
  const tol = Number(b?.tolerancia_excesso);
  const valor = { bloquear_nao_letivo: b?.bloquear_nao_letivo !== false, tolerancia_excesso: Number.isFinite(tol) && tol >= 0 && tol <= 100 ? tol : CFG_PADRAO.tolerancia_excesso };
  await db('configuracoes').insert({ chave: CHAVE_CFG, valor: JSON.stringify(valor), updated_by: usuarioId || null, updated_at: new Date() })
    .onConflict('chave').merge({ valor: JSON.stringify(valor), updated_by: usuarioId || null, updated_at: new Date() });
  return valor;
}

/* ---------- legendas ---------- */
// As 10 legendas do SAE: garantidas em instalação nova (o seed do SAE fica fora do git).
export const LEGENDAS_PADRAO = [
  { sigla: 'L', descricao: 'Letivo', letivo: true, cor: '#FFFFFF' }, { sigla: 'SL', descricao: 'Sábado Letivo', letivo: true, cor: '#DCFCE7' },
  { sigla: 'IB', descricao: 'Início de Bimestre', letivo: true, cor: '#DBEAFE' }, { sigla: 'TB', descricao: 'Término do Bimestre', letivo: true, cor: '#DBEAFE' },
  { sigla: 'NL', descricao: 'Não Letivo', letivo: false, cor: '#E5E7EB' }, { sigla: 'F', descricao: 'Feriado', letivo: false, cor: '#FECACA' },
  { sigla: 'RE', descricao: 'Recesso Escolar', letivo: false, cor: '#FEF3C7' }, { sigla: 'PL', descricao: 'Planejamento', letivo: false, cor: '#EDE9FE' },
  { sigla: 'S', descricao: 'Sábado', letivo: false, cor: '#F3F4F6' }, { sigla: 'D', descricao: 'Domingo', letivo: false, cor: '#F3F4F6' },
];
export async function garantirLegendas(trx = db) {
  await trx('calendario_legendas').insert(LEGENDAS_PADRAO.map((l) => ({ ...l, ativo: true }))).onConflict('sigla').ignore();
}
export async function legendas() {
  await garantirLegendas();
  return db('calendario_legendas').orderByRaw("array_position(array['L','SL','IB','TB','NL','F','RE','PL','S','D']::text[], sigla::text) nulls last, sigla");
}
export async function salvarLegenda(b) {
  const sigla = String(b?.sigla || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(sigla)) throw new HttpError(400, 'Sigla de 1 a 4 letras ou números.');
  const descricao = String(b?.descricao || '').trim().slice(0, 60);
  if (!descricao) throw new HttpError(400, 'Informe a descrição.');
  const cor = /^#[0-9A-Fa-f]{6}$/.test(String(b?.cor || '')) ? b.cor.toUpperCase() : '#FFFFFF';
  const row = { sigla, descricao, letivo: !!b.letivo, cor, ativo: b.ativo !== false };
  await db('calendario_legendas').insert(row).onConflict('sigla').merge(row);
  return row;
}
export async function excluirLegenda(sigla) {
  if (LEGENDAS_PADRAO.some((l) => l.sigla === sigla)) throw new HttpError(409, 'As legendas padrão não podem ser excluídas (pode desativar).');
  const uso = await db('calendario_dias').where({ legenda: sigla }).first();
  if (uso) throw new HttpError(409, 'Legenda em uso em algum calendário.');
  await db('calendario_legendas').where({ sigla }).del();
}

/* ---------- calendários ---------- */
export async function listar(ano) {
  const q = db('calendarios as c').select('c.*',
    db.raw('(select count(*) from calendario_dias d where d.calendario_id = c.id)::int as dias'),
    db.raw('(select count(*) from calendario_dias d where d.calendario_id = c.id and d.letivo)::int as letivos'),
    db.raw('(select count(*) from turmas t where t.calendario_id = c.id)::int as turmas'))
    .orderBy([{ column: 'c.ano', order: 'desc' }, { column: 'c.padrao', order: 'desc' }, { column: 'c.descricao' }]);
  if (ano) q.where('c.ano', Number(ano));
  return q;
}
export async function obter(id) {
  const c = await db('calendarios').where({ id: Number(id) }).first();
  if (!c) throw new HttpError(404, 'Calendário não encontrado.');
  return c;
}
function camposCalendario(b) {
  const ano = Number(b?.ano);
  if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw new HttpError(400, 'Ano inválido.');
  const descricao = String(b?.descricao || '').trim().slice(0, 100) || `Calendário Escolar ${ano}`;
  const data_inicio = exigeData(b?.data_inicio, 'Data inicial');
  const data_fim = exigeData(b?.data_fim, 'Data final');
  if (data_fim < data_inicio) throw new HttpError(400, 'A data final precisa ser depois da inicial.');
  if (Number(data_inicio.slice(0, 4)) !== ano || Number(data_fim.slice(0, 4)) !== ano) throw new HttpError(400, `O período precisa estar dentro do ano ${ano}.`);
  return { ano, descricao, data_inicio, data_fim, sabado_letivo: !!b.sabado_letivo, domingo_letivo: !!b.domingo_letivo, padrao: !!b.padrao, ativo: b.ativo !== false };
}
export async function salvar(id, b) {
  const c = camposCalendario(b);
  return db.transaction(async (trx) => {
    if (c.padrao) { const q = trx('calendarios').where({ ano: c.ano, padrao: true }); if (id) q.whereNot({ id }); await q.update({ padrao: false }); }
    if (id) { await obter(id); await trx('calendarios').where({ id }).update({ ...c, updated_at: trx.fn.now() }); return trx('calendarios').where({ id }).first(); }
    const [r] = await trx('calendarios').insert(c).returning('*');
    return r;
  });
}
export async function excluir(id) {
  await obter(id);
  const t = await db('turmas').where({ calendario_id: id }).count('* as n').first();
  if (Number(t.n)) throw new HttpError(409, `Há ${t.n} turma(s) usando este calendário. Troque o calendário delas antes de excluir.`);
  await db('calendarios').where({ id }).del();
}

/** Regra 3: gera os dias do período. Sem `recriar`, só cria as datas que faltam (não mexe no que foi ajustado). */
export async function gerar(id, { recriar = false } = {}) {
  const c = await obter(id);
  await garantirLegendas();
  return db.transaction(async (trx) => {
    let removidos = 0;
    if (recriar) removidos = await trx('calendario_dias').where({ calendario_id: id }).del();
    else removidos = await trx('calendario_dias').where({ calendario_id: id }).where((q) => q.where('data', '<', c.data_inicio).orWhere('data', '>', c.data_fim)).del();
    const linhas = [...datasEntre(c.data_inicio, c.data_fim)].map((data) => ({ calendario_id: c.id, data, ...legendaPadrao(data, c) }));
    let criados = 0;
    for (let i = 0; i < linhas.length; i += 500) criados += (await trx('calendario_dias').insert(linhas.slice(i, i + 500)).onConflict(['calendario_id', 'data']).ignore().returning('data')).length;
    return { criados, removidos, total: linhas.length };
  });
}

export async function dias(id, { mes } = {}) {
  await obter(id);
  const q = db('calendario_dias').where({ calendario_id: id }).orderBy('data');
  if (mes) { const r = intervaloMes(mes); q.whereBetween('data', [r.de, r.ate]); }
  return q;
}

/**
 * Atualização em lote (ex.: marcar recesso): { datas: [...], legenda, letivo?, observacao? } ou { dias: [{data, legenda, letivo?, observacao?}] }.
 * letivo vem da legenda, a menos que seja informado. Só aceita datas dentro do período do calendário.
 */
export async function salvarDias(id, b) {
  const c = await obter(id);
  const legs = new Map((await legendas()).map((l) => [l.sigla, l]));
  const itens = Array.isArray(b?.dias) ? b.dias : (Array.isArray(b?.datas) ? b.datas.map((data) => ({ data, legenda: b.legenda, letivo: b.letivo, observacao: b.observacao })) : []);
  if (!itens.length) throw new HttpError(400, 'Nenhuma data informada.');
  if (itens.length > 400) throw new HttpError(400, 'No máximo 400 datas por vez.');
  const linhas = itens.map((d) => {
    exigeData(d.data);
    if (d.data < c.data_inicio || d.data > c.data_fim) throw new HttpError(400, `${d.data.split('-').reverse().join('/')} está fora do período do calendário.`);
    const l = legs.get(String(d.legenda || '').toUpperCase());
    if (!l) throw new HttpError(400, `Legenda inválida: ${d.legenda}.`);
    return { calendario_id: c.id, data: d.data, legenda: l.sigla, letivo: typeof d.letivo === 'boolean' ? d.letivo : l.letivo, observacao: d.observacao ? String(d.observacao).slice(0, 200) : null };
  });
  await db('calendario_dias').insert(linhas).onConflict(['calendario_id', 'data']).merge(['legenda', 'letivo', 'observacao']);
  return { alterados: linhas.length };
}

/** Copia os feriados (legenda F) do calendário do ano anterior; os móveis acompanham a Páscoa. */
export async function copiarFeriados(id, { origemId = null } = {}) {
  const c = await obter(id);
  const origem = origemId ? await obter(origemId)
    : await db('calendarios').where('ano', c.ano - 1).orderBy([{ column: 'padrao', order: 'desc' }, { column: 'id' }]).first();
  if (!origem) throw new HttpError(404, `Não há calendário de ${c.ano - 1} para copiar os feriados.`);
  const feriados = await db('calendario_dias').where({ calendario_id: origem.id, legenda: 'F' }).orderBy('data');
  const linhas = [];
  for (const f of feriados) {
    const data = feriadoNoAno(f.data, c.ano);
    if (data && data >= c.data_inicio && data <= c.data_fim) linhas.push({ calendario_id: c.id, data, legenda: 'F', letivo: false, observacao: f.observacao });
  }
  if (linhas.length) await db('calendario_dias').insert(linhas).onConflict(['calendario_id', 'data']).merge(['legenda', 'letivo', 'observacao']);
  return { origem: { id: origem.id, ano: origem.ano, descricao: origem.descricao }, copiados: linhas.length, datas: linhas.map((l) => l.data) };
}

/* ---------- fases ---------- */
export async function fases(id) {
  const c = await obter(id);
  const linhas = await db('calendario_fases as f').leftJoin('turmas as t', 't.id', 'f.turma_id').where('f.calendario_id', id)
    .select('f.*', 't.serie', 't.nome as turma_nome', 't.turno').orderByRaw('f.turma_id nulls first, f.numero');
  return { calendario: c, fases: linhas };
}
/** Confere as fases e devolve as linhas prontas para gravar (não acessa o banco). */
export function linhasFases(c, fasesBrutas, turmaId) {
  const lista = (Array.isArray(fasesBrutas) ? fasesBrutas : []).map((f) => {
    const numero = Number(f.numero);
    if (!Number.isInteger(numero) || numero < 1 || numero > 5) throw new HttpError(400, 'Número da fase de 1 a 5.');
    const inicio = exigeData(f.inicio, `Início da fase ${numero}`);
    const fim = f.fim ? exigeData(f.fim, `Fim da fase ${numero}`) : null;
    if (fim && fim < inicio) throw new HttpError(400, `Fase ${numero}: o fim precisa ser depois do início.`);
    if (inicio < c.data_inicio || inicio > c.data_fim) throw new HttpError(400, `Fase ${numero}: início fora do período do calendário.`);
    return { calendario_id: c.id, turma_id: turmaId, numero, nome: String(f.nome || 'Bimestre').slice(0, 40), inicio, fim };
  });
  if (new Set(lista.map((f) => f.numero)).size !== lista.length) throw new HttpError(400, 'Número de fase repetido.');
  const ord = [...lista].sort((a, b2) => a.numero - b2.numero);
  for (let i = 1; i < ord.length; i++) if (ord[i].inicio <= ord[i - 1].inicio || (ord[i - 1].fim && ord[i].inicio <= ord[i - 1].fim)) throw new HttpError(400, `A fase ${ord[i].numero} começa antes do fim da fase ${ord[i - 1].numero}.`);
  return lista;
}
/** Substitui as fases de um nível: { turma_id: null|id, fases: [{numero, nome, inicio, fim}] } */
export async function salvarFases(id, b) {
  const c = await obter(id);
  const turmaId = b?.turma_id ? Number(b.turma_id) : null;
  if (turmaId && !(await db('turmas').where({ id: turmaId }).first())) throw new HttpError(404, 'Turma não encontrada.');
  const lista = linhasFases(c, b?.fases, turmaId);
  await db.transaction(async (trx) => {
    const q = trx('calendario_fases').where({ calendario_id: c.id });
    if (turmaId) q.where({ turma_id: turmaId }); else q.whereNull('turma_id');
    await q.del();
    if (lista.length) await trx('calendario_fases').insert(lista);
  });
  return fases(id);
}

/* ---------- horários de aula ---------- */
// Faixa de cada turno para conferir os tempos (aviso, não bloqueio). Integral: sem restrição. Ajuste aqui.
export const FAIXAS_TURNO = { Matutino: ['06:00', '13:00'], Vespertino: ['12:00', '19:00'], Noturno: ['18:00', '23:59'] };
export const TOLERANCIA_AVISO_MIN = 60;
/** Avisos do horário: tempos fora da faixa do turno. */
export function avisosTempos(turno, tempos) {
  const f = FAIXAS_TURNO[turno];
  if (!f) return [];
  return tempos.filter((t) => t.inicio < f[0] || t.fim > f[1]).map((t) => `Aula ${t.aula} fora do turno ${turno} (${f[0]}–${f[1]}).`);
}
const pedirConfirmacao = (avisos) => { throw new HttpError(409, `${avisos.join(' ')} Salvar mesmo assim?`, { confirmar: true, avisos }); };
export const horarios = () => db('horarios_aula as h').select('h.*',
  db.raw('(select count(*) from horarios_aula_tempos x where x.horario_id = h.id)::int as tempos'),
  db.raw('(select count(*) from turmas t where t.horario_aula_id = h.id)::int as turmas')).orderBy([{ column: 'h.ativo', order: 'desc' }, 'h.turno', 'h.descricao']);
export async function salvarHorario(id, b, { confirmar = false } = {}) {
  const row = { descricao: String(b?.descricao || '').trim().slice(0, 80), turno: b?.turno ? String(b.turno).slice(0, 30) : null, tolerancia_min: b?.tolerancia_min === '' || b?.tolerancia_min == null ? null : Number(b.tolerancia_min), ativo: b?.ativo !== false };
  if (!row.descricao) throw new HttpError(400, 'Informe a descrição do horário.');
  if (row.tolerancia_min !== null && (!Number.isInteger(row.tolerancia_min) || row.tolerancia_min < 0 || row.tolerancia_min > 120)) throw new HttpError(400, 'Tolerância de 0 a 120 minutos.');
  if (!confirmar && row.tolerancia_min > TOLERANCIA_AVISO_MIN) pedirConfirmacao([`Tolerância de ${row.tolerancia_min} min passa de ${TOLERANCIA_AVISO_MIN} min.`]);
  if (id) { const n = await db('horarios_aula').where({ id }).update(row); if (!n) throw new HttpError(404, 'Horário não encontrado.'); return db('horarios_aula').where({ id }).first(); }
  const [r] = await db('horarios_aula').insert(row).returning('*');
  return r;
}
export async function excluirHorario(id) {
  const t = await db('turmas').where({ horario_aula_id: id }).count('* as n').first();
  if (Number(t.n)) throw new HttpError(409, `Há ${t.n} turma(s) usando este horário.`);
  await db('horarios_aula').where({ id }).del();
}
export const tempos = (id) => db('horarios_aula_tempos').where({ horario_id: id }).orderBy('aula');
const hhmm = (v, rot) => { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''))) throw new HttpError(400, `${rot}: hora inválida (HH:MM).`); return v; };
/** Substitui os tempos de um horário; fim > início e sem sobreposição. */
export async function salvarTempos(id, lista, { confirmar = false } = {}) {
  const h = await db('horarios_aula').where({ id }).first();
  if (!h) throw new HttpError(404, 'Horário não encontrado.');
  const t = (Array.isArray(lista) ? lista : []).map((x) => {
    const aula = Number(x.aula);
    if (!Number.isInteger(aula) || aula < 1 || aula > 20) throw new HttpError(400, 'Nº da aula de 1 a 20.');
    const inicio = hhmm(x.inicio, `Aula ${aula}, início`), fim = hhmm(x.fim, `Aula ${aula}, fim`);
    if (fim <= inicio) throw new HttpError(400, `Aula ${aula}: o fim precisa ser depois do início.`);
    return { horario_id: id, aula, inicio, fim, intervalo_apos: !!x.intervalo_apos };
  }).sort((a, b) => a.aula - b.aula);
  if (new Set(t.map((x) => x.aula)).size !== t.length) throw new HttpError(400, 'Nº de aula repetido.');
  const porInicio = [...t].sort((a, b) => a.inicio.localeCompare(b.inicio));
  for (let i = 1; i < porInicio.length; i++) if (porInicio[i].inicio < porInicio[i - 1].fim) throw new HttpError(400, `Os tempos das aulas ${porInicio[i - 1].aula} e ${porInicio[i].aula} se sobrepõem.`);
  const avisos = avisosTempos(h.turno, t);
  if (avisos.length && !confirmar) pedirConfirmacao(avisos);
  await db.transaction(async (trx) => {
    await trx('horarios_aula_tempos').where({ horario_id: id }).del();
    if (t.length) await trx('horarios_aula_tempos').insert(t);
  });
  return tempos(id);
}

/* ---------- turma: calendário efetivo, bimestre, grade, previstas, C.H. ---------- */
export async function turma(id) {
  const t = await db('turmas').where({ id: Number(id) }).first();
  if (!t) throw new HttpError(404, 'Turma não encontrada.');
  return t;
}

/** Regra 1: calendário da turma; senão o padrão do ano; senão null ("turma sem calendário"). */
export async function calendarioDaTurma(t) {
  if (t.calendario_id) { const c = await db('calendarios').where({ id: t.calendario_id }).first(); if (c) return c; }
  return (await db('calendarios').where({ ano: t.ano, padrao: true }).first()) || null;
}

/** Período efetivo: dentro do calendário e das datas da turma (regra 2). */
export function periodoEfetivo(t, cal) {
  return { inicio: maior(cal?.data_inicio, t.data_inicio) || `${t.ano}-01-01`, fim: menor(cal?.data_fim, t.data_fim) || `${t.ano}-12-31` };
}

/** Regra 4: fases da turma e do calendário já resolvidas. */
export async function fasesDaTurma(t, cal = undefined) {
  const c = cal === undefined ? await calendarioDaTurma(t) : cal;
  if (!c) return { fasesTurma: [], fasesCalendario: [] };
  const todas = await db('calendario_fases').where({ calendario_id: c.id }).where((q) => q.whereNull('turma_id').orWhere('turma_id', t.id)).orderBy('numero');
  const fim = t.data_fim || c.data_fim;
  return {
    fasesTurma: resolverFases(todas.filter((f) => f.turma_id === t.id), fim),
    fasesCalendario: resolverFases(todas.filter((f) => !f.turma_id), fim),
  };
}

export async function bimestreDaData(t, iso) {
  const f = await fasesDaTurma(t);
  return bimestreDe(iso, f);
}

/** Intervalo [inicio, fim] de um bimestre na turma (pelas fases; senão pelos meses). */
export async function periodoDoBimestre(t, numero, cal = undefined) {
  const c = cal === undefined ? await calendarioDaTurma(t) : cal;
  const f = await fasesDaTurma(t, c);
  const lista = f.fasesTurma.length ? f.fasesTurma : f.fasesCalendario;
  const ef = periodoEfetivo(t, c);
  const fase = lista.find((x) => x.numero === numero);
  if (fase) return { inicio: maior(fase.inicio, ef.inicio), fim: menor(fase.fim || ef.fim, ef.fim) };
  const meses = { 1: ['01-01', '04-30'], 2: ['05-01', '07-31'], 3: ['08-01', '09-30'], 4: ['10-01', '12-31'] }[numero];
  if (!meses) throw new HttpError(400, 'Bimestre inválido.');
  return { inicio: maior(`${t.ano}-${meses[0]}`, ef.inicio), fim: menor(`${t.ano}-${meses[1]}`, ef.fim) };
}

export async function nFases(t, cal = undefined) {
  const f = await fasesDaTurma(t, cal);
  return (f.fasesTurma.length || f.fasesCalendario.length || 4);
}

/** Grade da turma em versões: Map(vigente_desde -> linhas). */
export async function versoesDaGrade(turmaId) {
  const linhas = await db('grade_horaria').where({ turma_id: turmaId }).orderBy(['vigente_desde', 'dia_semana', 'aula']);
  const m = new Map();
  for (const g of linhas) { if (!m.has(g.vigente_desde)) m.set(g.vigente_desde, []); m.get(g.vigente_desde).push(g); }
  return m;
}

const matrizDaTurma = (t) => db('matriz_curricular as m').join('disciplinas as d', 'd.id', 'm.disciplina_id')
  .where('m.ano', t.ano).whereRaw('lower(m.serie) = lower(?)', [t.serie]).select('m.*', 'd.nome as disciplina', 'd.sigla');

/** Dias letivos (com a marcação) do calendário da turma num intervalo, já limitados ao período da turma. */
export async function diasDaTurma(t, de, ate, cal = undefined) {
  const c = cal === undefined ? await calendarioDaTurma(t) : cal;
  if (!c) return null;
  const ef = periodoEfetivo(t, c);
  const ini = maior(de, ef.inicio), fim = menor(ate, ef.fim);
  if (ini > fim) return [];
  return db('calendario_dias').where({ calendario_id: c.id }).whereBetween('data', [ini, fim]).select('data', 'letivo', 'legenda').orderBy('data');
}

/** Regra 5: aulas previstas (por data e disciplina) num período. */
export async function previstas(t, { de, ate, disciplinaId = null, cal = undefined } = {}) {
  const c = cal === undefined ? await calendarioDaTurma(t) : cal;
  if (!c) return { semCalendario: true, porData: new Map(), total: new Map() };
  const ef = periodoEfetivo(t, c);
  const ini = maior(de, ef.inicio), fim = menor(ate, ef.fim);
  const [diasL, versoes, matriz, ajustes] = await Promise.all([
    diasDaTurma(t, ini, fim, c), versoesDaGrade(t.id), matrizDaTurma(t),
    db('aula_ajustes').where({ turma_id: t.id }).whereBetween('data', [ini, fim]),
  ]);
  const porData = calcularPrevistas({ dias: diasL || [], versoes, matriz, ajustes, disciplinaId });
  const total = new Map();
  for (const m of porData.values()) for (const [d, n] of m) total.set(d, (total.get(d) || 0) + n);
  for (const [d, n] of total) total.set(d, Math.round(n));
  return { semCalendario: false, porData, total, temGrade: versoes.size > 0, calendario: c, periodo: { inicio: ini, fim } };
}

/** Regra 6: meta anual e por fase de cada disciplina da turma (componentes da turma prevalecem). */
export async function metas(t) {
  const [mat, comp] = await Promise.all([
    matrizDaTurma(t),
    db('turma_componentes as c').join('disciplinas as d', 'd.id', 'c.disciplina_id').where('c.turma_id', t.id).select('c.*', 'd.nome as disciplina', 'd.sigla'),
  ]);
  const out = new Map();
  for (const m of mat) out.set(m.disciplina_id, { disciplina_id: m.disciplina_id, disciplina: m.disciplina, sigla: m.sigla, anual: m.carga_horaria, ch_fases: Array.isArray(m.ch_fases) ? m.ch_fases : null, aulas_semana: m.aulas_semana, origem: 'matriz', tipo: 'curricular' });
  for (const c of comp) {
    const base = out.get(c.disciplina_id);
    out.set(c.disciplina_id, { disciplina_id: c.disciplina_id, disciplina: c.disciplina, sigla: c.sigla, anual: c.carga_horaria ?? base?.anual ?? null, ch_fases: base?.ch_fases || null, aulas_semana: c.aulas_semana ?? base?.aulas_semana ?? null, origem: 'turma', tipo: c.tipo });
  }
  return out;
}
export const metaDaFase = (m, numero, n) => {
  if (!m || m.anual === null || m.anual === undefined) return null;
  if (numero && Array.isArray(m.ch_fases) && m.ch_fases[numero - 1] !== undefined && m.ch_fases[numero - 1] !== null) return Number(m.ch_fases[numero - 1]);
  return numero ? Math.round((m.anual / n) * 10) / 10 : m.anual;
};

/** Regra 7: aulas dadas (diário) por disciplina num período. */
export async function dadas(t, { de, ate, disciplinaId = null } = {}) {
  const q = db('diario_aulas').where({ turma_id: t.id }).groupBy('disciplina_id').select('disciplina_id', db.raw('sum(aulas)::int as n'));
  if (de) q.where('data', '>=', de);
  if (ate) q.where('data', '<=', ate);
  if (disciplinaId) q.where({ disciplina_id: disciplinaId });
  return new Map((await q).map((r) => [r.disciplina_id, r.n]));
}

/**
 * Carga horária da turma (regras 6–8): por disciplina, meta × previstas × dadas, no ano ou num bimestre.
 * hoje: para a projeção (previstas a partir de amanhã).
 */
export async function cargaHoraria(t, { bimestre = null, hoje = hojeIso(), disciplinas = null } = {}) {
  const cfg = await config();
  const cal = await calendarioDaTurma(t);
  const n = await nFases(t, cal);
  const per = bimestre ? await periodoDoBimestre(t, Number(bimestre), cal) : periodoEfetivo(t, cal);
  const [ms, prev, dd] = await Promise.all([metas(t), previstas(t, { de: per.inicio, ate: per.fim, cal }), dadas(t, { de: per.inicio, ate: per.fim })]);
  // previstas a partir de amanhã (para a projeção)
  const amanha = somaDias(hoje, 1);
  const futuras = new Map();
  for (const [data, m] of prev.porData) if (data >= amanha) for (const [d, q] of m) futuras.set(d, (futuras.get(d) || 0) + q);
  const ids = new Set([...ms.keys(), ...prev.total.keys(), ...dd.keys()]);
  const nomes = new Map((await db('disciplinas').whereIn('id', [...ids]).select('id', 'nome', 'sigla')).map((d) => [d.id, d]));
  const linhas = [...ids].filter((id) => !disciplinas || disciplinas.includes(id)).map((id) => {
    const m = ms.get(id);
    const meta = metaDaFase(m, bimestre ? Number(bimestre) : null, n);
    const previstasN = prev.total.get(id) || 0;
    const dadasN = dd.get(id) || 0;
    const projecao = dadasN + Math.round(futuras.get(id) || 0);
    return {
      disciplina_id: id, disciplina: m?.disciplina || nomes.get(id)?.nome || `#${id}`, sigla: m?.sigla || nomes.get(id)?.sigla || null,
      origem: m?.origem || null, tipo: m?.tipo || null, meta, previstas: previstasN, dadas: dadasN, projecao,
      saldo_previsto: meta === null ? null : Math.round((previstasN - meta) * 10) / 10,
      saldo: meta === null ? null : Math.round((projecao - meta) * 10) / 10,
      situacao: situacaoCH(meta, projecao, cfg.tolerancia_excesso),
      horas_previstas: Math.round((previstasN * (t.minutos_hora_aula || 0)) / 6) / 10,
      horas_dadas: Math.round((dadasN * (t.minutos_hora_aula || 0)) / 6) / 10,
    };
  }).sort((a, b) => a.disciplina.localeCompare(b.disciplina, 'pt-BR'));
  return { turma: { id: t.id, ano: t.ano, serie: t.serie, nome: t.nome, turno: t.turno, minutos_hora_aula: t.minutos_hora_aula }, calendario: cal ? { id: cal.id, descricao: cal.descricao } : null, semCalendario: !cal, temGrade: prev.temGrade ?? false, bimestre: bimestre ? Number(bimestre) : null, periodo: per, tolerancia: cfg.tolerancia_excesso, linhas };
}

/** Regra 9: valida um lançamento do diário. Devolve { bimestre, letivo, naGrade, avisos[], bloqueio }. */
export async function avaliarLancamento(t, disciplinaId, iso) {
  const cfg = await config();
  const cal = await calendarioDaTurma(t);
  const f = await fasesDaTurma(t, cal);
  const b = bimestreDe(iso, f);
  const avisos = [];
  if (!cal) return { bimestre: b.numero, origemBimestre: b.origem, letivo: null, naGrade: null, avisos: ['Turma sem calendário: o dia letivo não foi conferido.'], bloqueio: null, semCalendario: true };
  const dia = await db('calendario_dias as d').join('calendario_legendas as l', 'l.sigla', 'd.legenda').where({ 'd.calendario_id': cal.id, 'd.data': iso }).first('d.letivo', 'd.legenda', 'l.descricao', 'd.observacao');
  const ef = periodoEfetivo(t, cal);
  const fora = iso < ef.inicio || iso > ef.fim;
  const letivo = !!dia?.letivo && !fora;
  let bloqueio = null;
  if (!letivo) {
    const motivo = fora ? 'fora do período letivo da turma' : dia ? `${dia.descricao.toLowerCase()}${dia.observacao ? ` (${dia.observacao})` : ''}` : 'sem marcação no calendário';
    const msg = `${iso.split('-').reverse().join('/')} não é dia letivo: ${motivo}.`;
    if (cfg.bloquear_nao_letivo) bloqueio = `${msg} Para lançar, ajuste o calendário escolar.`; else avisos.push(msg);
  }
  const versoes = await versoesDaGrade(t.id);
  let naGrade = null;
  if (versoes.size) {
    const ds = diaSemana(iso);
    naGrade = versaoDaGrade(versoes, iso).some((g) => g.dia_semana === ds && g.disciplina_id === Number(disciplinaId));
    const extra = await db('aula_ajustes').where({ turma_id: t.id, data: iso, tipo: 'extra', disciplina_id: disciplinaId }).first();
    if (!naGrade && !extra && letivo) avisos.push('Esta disciplina não tem aula na grade neste dia (pode ser reposição).');
  }
  return { bimestre: b.numero, origemBimestre: b.origem, letivo, legenda: dia?.legenda || null, naGrade, avisos, bloqueio, semCalendario: false };
}

/* ---------- grade (cadastro) ---------- */
export async function grade(turmaId) {
  const t = await turma(turmaId);
  const versoes = await versoesDaGrade(t.id);
  const vig = [...versoes.keys()].sort();
  const atual = vig.length ? versaoDaGrade(versoes, hojeIso()) : [];
  const vigAtual = vig.length ? atual[0]?.vigente_desde : null;
  const temposH = t.horario_aula_id ? await tempos(t.horario_aula_id) : [];
  const nomes = new Map((await db('disciplinas').select('id', 'nome', 'sigla')).map((d) => [d.id, d]));
  const profs = new Map((await db('usuarios').select('id', 'nome_completo')).map((u) => [u.id, u.nome_completo]));
  const fmt = (g) => ({ dia_semana: g.dia_semana, aula: g.aula, disciplina_id: g.disciplina_id, disciplina: nomes.get(g.disciplina_id)?.nome, professor_id: g.professor_id, professor: g.professor_id ? profs.get(g.professor_id) : null });
  // opções da tela: disciplinas (as da matriz/turma primeiro) e professores de cada disciplina
  const naTurma = new Set((await metas(t)).keys());
  const disciplinas = (await db('disciplinas').where({ ativo: true }).orWhereIn('id', [...naTurma]).select('id', 'nome', 'sigla').orderBy('nome')).map((d) => ({ ...d, na_turma: naTurma.has(d.id) }));
  const ud = await db('usuario_disciplinas as ud').join('usuarios as u', 'u.id', 'ud.usuario_id').where('u.situacao', 'Ativo').select('u.id', 'u.nome_completo', 'ud.disciplina_id');
  const professores = [...ud.reduce((m, r) => { if (!m.has(r.id)) m.set(r.id, { id: r.id, nome: r.nome_completo, disciplinas: [] }); m.get(r.id).disciplinas.push(r.disciplina_id); return m; }, new Map()).values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const horario = t.horario_aula_id ? await db('horarios_aula').where({ id: t.horario_aula_id }).first('id', 'descricao') : null;
  return { turma: { id: t.id, ano: t.ano, serie: t.serie, nome: t.nome, turno: t.turno, horario_aula_id: t.horario_aula_id, data_inicio: t.data_inicio }, horario, disciplinas, professores, tempos: temposH, versoes: vig, vigente_desde: vigAtual, linhas: atual.map(fmt), todas: Object.fromEntries(vig.map((v) => [v, versoes.get(v).map(fmt)])) };
}

/**
 * Grava uma versão da grade: { vigente_desde, linhas: [{dia_semana, aula, disciplina_id, professor_id}] }.
 * Mesma vigente_desde substitui a versão; outra data cria versão nova (as datas anteriores seguem a versão anterior — regra 10).
 * A aula precisa existir no horário da turma (quando ele tem tempos).
 */
export async function salvarGrade(turmaId, b) {
  const t = await turma(turmaId);
  const vig = b?.vigente_desde ? exigeData(b.vigente_desde, 'Vigente desde') : (t.data_inicio || `${t.ano}-01-01`);
  const temposH = t.horario_aula_id ? (await tempos(t.horario_aula_id)).map((x) => x.aula) : [];
  const discs = new Set((await db('disciplinas').pluck('id')));
  const linhas = (Array.isArray(b?.linhas) ? b.linhas : []).filter((l) => l && l.disciplina_id).map((l) => {
    const dia_semana = Number(l.dia_semana), aula = Number(l.aula), disciplina_id = Number(l.disciplina_id);
    if (!Number.isInteger(dia_semana) || dia_semana < 1 || dia_semana > 7) throw new HttpError(400, 'Dia da semana inválido.');
    if (!Number.isInteger(aula) || aula < 1 || aula > 20) throw new HttpError(400, 'Nº da aula inválido.');
    if (temposH.length && !temposH.includes(aula)) throw new HttpError(400, `A aula ${aula} não existe no horário da turma.`);
    if (!discs.has(disciplina_id)) throw new HttpError(400, 'Disciplina inválida.');
    return { turma_id: t.id, dia_semana, aula, disciplina_id, professor_id: l.professor_id ? Number(l.professor_id) : null, vigente_desde: vig };
  });
  const chaves = new Set(linhas.map((l) => `${l.dia_semana}-${l.aula}`));
  if (chaves.size !== linhas.length) throw new HttpError(400, 'Há dois lançamentos no mesmo dia e aula.');
  await db.transaction(async (trx) => {
    await trx('grade_horaria').where({ turma_id: t.id, vigente_desde: vig }).del();
    if (linhas.length) await trx('grade_horaria').insert(linhas);
  });
  return grade(t.id);
}
export async function excluirVersaoGrade(turmaId, vigente) {
  await turma(turmaId);
  const n = await db('grade_horaria').where({ turma_id: turmaId, vigente_desde: exigeData(vigente) }).del();
  if (!n) throw new HttpError(404, 'Versão da grade não encontrada.');
}
/** Copia a grade vigente de outra turma como nova versão desta. */
export async function copiarGrade(turmaId, origemId, vigente) {
  const o = await grade(origemId);
  if (!o.linhas.length) throw new HttpError(404, 'A turma de origem não tem grade.');
  return salvarGrade(turmaId, { vigente_desde: vigente, linhas: o.linhas.map((l) => ({ ...l, professor_id: l.professor_id })) });
}

/* ---------- aulas previstas (tela) e ajustes ---------- */
export async function aulasPrevistas(turmaId, { disciplinaId = null, mes = null } = {}) {
  const t = await turma(turmaId);
  const cal = await calendarioDaTurma(t);
  if (!cal) return { semCalendario: true, dias: [], ajustes: [] };
  let de, ate;
  if (mes) ({ de, ate } = intervaloMes(mes));
  const p = await previstas(t, { de, ate, disciplinaId: disciplinaId ? Number(disciplinaId) : null, cal });
  const diasCal = await diasDaTurma(t, p.periodo.inicio, p.periodo.fim, cal);
  const versoes = await versoesDaGrade(t.id);
  const ajustes = await db('aula_ajustes as a').leftJoin('disciplinas as d', 'd.id', 'a.disciplina_id').where('a.turma_id', t.id).whereBetween('a.data', [p.periodo.inicio, p.periodo.fim]).select('a.*', 'd.nome as disciplina').orderBy(['a.data', 'a.id']);
  const nomes = new Map((await db('disciplinas').select('id', 'nome')).map((d) => [d.id, d.nome]));
  const dias = (diasCal || []).map((d) => {
    const ds = diaSemana(d.data);
    const grade = versoes.size ? versaoDaGrade(versoes, d.data).filter((g) => g.dia_semana === ds && (!disciplinaId || g.disciplina_id === Number(disciplinaId))).map((g) => ({ aula: g.aula, disciplina_id: g.disciplina_id, disciplina: nomes.get(g.disciplina_id) })) : [];
    const prev = p.porData.get(d.data);
    return { data: d.data, legenda: d.legenda, letivo: d.letivo, grade, previstas: prev ? Math.round([...prev.values()].reduce((a, b) => a + b, 0) * 10) / 10 : 0 };
  });
  const total = [...p.total.entries()].map(([id, n]) => ({ disciplina_id: id, disciplina: nomes.get(id), previstas: n })).sort((a, b) => a.disciplina.localeCompare(b.disciplina, 'pt-BR'));
  return { semCalendario: false, temGrade: p.temGrade, calendario: { id: cal.id, descricao: cal.descricao }, periodo: p.periodo, dias, ajustes, total };
}
export async function criarAjuste(turmaId, b, usuarioId) {
  const t = await turma(turmaId);
  const tipo = b?.tipo;
  if (!['cancelada', 'extra'].includes(tipo)) throw new HttpError(400, 'Tipo de ajuste inválido.');
  const data = exigeData(b?.data);
  const disciplina_id = b?.disciplina_id ? Number(b.disciplina_id) : null;
  if (tipo === 'extra' && !disciplina_id) throw new HttpError(400, 'Aula extra precisa da disciplina.');
  const aula = b?.aula ? Number(b.aula) : null;
  const cal = await calendarioDaTurma(t);
  const ef = periodoEfetivo(t, cal);
  if (data < ef.inicio || data > ef.fim) throw new HttpError(400, 'Data fora do período letivo da turma.');
  const [r] = await db('aula_ajustes').insert({ turma_id: t.id, disciplina_id, data, aula, tipo, motivo: b?.motivo ? String(b.motivo).slice(0, 200) : null, criado_por: usuarioId || null }).returning('*');
  return r;
}
export async function excluirAjuste(turmaId, ajusteId) {
  const n = await db('aula_ajustes').where({ id: Number(ajusteId), turma_id: Number(turmaId) }).del();
  if (!n) throw new HttpError(404, 'Ajuste não encontrado.');
}
