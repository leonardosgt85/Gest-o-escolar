// Cálculo das notas igual ao SAE (Mhund):
//   notas parciais (avaliações do esquema) --fórmula do esquema--> M. Geral do bimestre (nota fechada)
//   notas fechadas --fórmula do curso--> Média Anual -> Recuperação Final -> Média Final -> Resultado
// As notas fechadas, médias e resultados NÃO são gravados: saem das parciais na hora (como as aulas previstas).
// Guarda o valor bruto e arredonda conforme a fórmula ("usar arredondamento", "arredonda notas antes de calcular médias").
import { db } from '../db.js';
import { HttpError } from '../util.js';

/* ================= puro (testável sem banco) ================= */

const r2 = (v) => Math.round(v * 100) / 100;
export const REGRA_SIMULADO = { nenhuma: '', substitui_menor_se_maior: 'Sim. substitui a menor nota se for maior', substitui_menor_sempre: 'Sim. substitui a menor nota' };

/**
 * Arredondamento por faixas da parte decimal (tabela do SAE).
 * faixas: [{ate, resultado}] — parte decimal <= ate vira resultado (1 = inteiro seguinte).
 * Padrão: ≤0,24 → ,0 · ≤0,74 → ,5 · resto → inteiro seguinte.
 */
export function arredondar(v, faixas) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
  if (!faixas?.length) return r2(Number(v));
  const n = Number(v);
  const inteiro = Math.floor(n + 1e-9);
  const dec = r2(n - inteiro);
  const f = [...faixas].map((x) => ({ ate: Number(x.ate), resultado: Number(x.resultado) })).sort((a, b) => a.ate - b.ate).find((x) => dec <= x.ate + 1e-9);
  return r2(inteiro + (f ? f.resultado : dec));
}

/** Casas decimais "desconsiderando as demais" (trunca), como o SAE. */
export const truncar = (v, casas = 1) => (v === null || v === undefined ? null : Math.trunc(Number(v) * 10 ** casas + 1e-9) / 10 ** casas);

/**
 * Expressão da fórmula do esquema: números (vírgula ou ponto), siglas das avaliações, + - * / ( ) e as funções
 * MAX, MIN, MEDIA (média das informadas), SOMA, SE(cond; sim; não) com comparações > < >= <= = <>.
 * Sigla sem nota lançada = vazio: a conta toda fica vazia (exceto dentro de MEDIA/SOMA/MAX/MIN, que ignoram vazios).
 */
export function compilarFormula(expr) {
  const src = String(expr || '').trim();
  if (!src) throw new HttpError(400, 'Informe a fórmula da média do bimestre.');
  const toks = [];
  const re = /\s*(?:(\d+(?:[.,]\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(>=|<=|<>|[-+*/(),;<>=]))/y;
  let m;
  re.lastIndex = 0;
  while (re.lastIndex < src.length) {
    const ini = re.lastIndex;
    m = re.exec(src);
    if (!m || m.index !== ini) { if (/^\s*$/.test(src.slice(ini))) break; throw new HttpError(400, `Fórmula inválida perto de "${src.slice(ini, ini + 8)}".`); }
    if (m[1]) toks.push({ t: 'n', v: Number(m[1].replace(',', '.')) });
    else if (m[2]) toks.push({ t: 'id', v: m[2].toUpperCase() });
    else toks.push({ t: 'op', v: m[3] === ';' ? ',' : m[3] });
  }
  let i = 0;
  const peek = () => toks[i];
  const take = (v) => { if (peek()?.v === v) { i++; return true; } return false; };
  const need = (v) => { if (!take(v)) throw new HttpError(400, `Fórmula inválida: esperado "${v}".`); };
  const FUNCS = new Set(['MAX', 'MIN', 'MEDIA', 'SOMA', 'SE']);
  const siglas = new Set();
  function primario() {
    const t = toks[i++];
    if (!t) throw new HttpError(400, 'Fórmula incompleta.');
    if (t.t === 'n') return () => t.v;
    if (t.v === '(') { const e = comparacao(); need(')'); return e; }
    if (t.v === '-') { const e = primario(); return (s) => { const x = e(s); return x === null ? null : -x; }; }
    if (t.t === 'id') {
      if (FUNCS.has(t.v) && peek()?.v === '(') {
        i++;
        const args = [];
        if (!take(')')) { do args.push(comparacao()); while (take(',')); need(')'); }
        const f = t.v;
        if (f === 'SE') {
          if (args.length !== 3) throw new HttpError(400, 'SE precisa de 3 partes: SE(condição; se sim; se não).');
          return (s) => { const c = args[0](s); return c === null ? null : c ? args[1](s) : args[2](s); };
        }
        return (s) => {
          const v = args.map((a) => a(s)).filter((x) => x !== null);
          if (!v.length) return null;
          if (f === 'MAX') return Math.max(...v);
          if (f === 'MIN') return Math.min(...v);
          if (f === 'SOMA') return v.reduce((a, b) => a + b, 0);
          return v.reduce((a, b) => a + b, 0) / v.length;
        };
      }
      siglas.add(t.v);
      return (s) => (s[t.v] === undefined || s[t.v] === null ? null : Number(s[t.v]));
    }
    throw new HttpError(400, `Fórmula inválida perto de "${t.v}".`);
  }
  function termo() {
    let e = primario();
    while (peek()?.v === '*' || peek()?.v === '/') {
      const op = toks[i++].v; const a = e, b = primario();
      e = (s) => { const x = a(s), y = b(s); if (x === null || y === null) return null; if (op === '*') return x * y; return y === 0 ? null : x / y; };
    }
    return e;
  }
  function soma() {
    let e = termo();
    while (peek()?.v === '+' || peek()?.v === '-') {
      const op = toks[i++].v; const a = e, b = termo();
      e = (s) => { const x = a(s), y = b(s); return x === null || y === null ? null : op === '+' ? x + y : x - y; };
    }
    return e;
  }
  function comparacao() {
    const a = soma();
    const op = peek()?.v;
    if (!['>', '<', '>=', '<=', '=', '<>'].includes(op)) return a;
    i++;
    const b = soma();
    return (s) => {
      const x = a(s), y = b(s);
      if (x === null || y === null) return null;
      return { '>': x > y, '<': x < y, '>=': x >= y, '<=': x <= y, '=': x === y, '<>': x !== y }[op] ? 1 : 0;
    };
  }
  const raiz = comparacao();
  if (i !== toks.length) throw new HttpError(400, `Fórmula inválida perto de "${toks[i].v}".`);
  return { calcular: (s) => raiz(s), siglas: [...siglas] };
}

const arrMedia = (v, formula, faixas) => (v === null ? null : formula && formula.usar_arredondamento !== 'nao' ? arredondar(v, faixas) : truncar(v, formula?.casas_decimais ?? 2));

/**
 * Nota fechada do bimestre (M. Geral). notas: { SIGLA: valor } das avaliações lançadas.
 * Devolve { bruta, nota, dispensado, faltando: [siglas usadas e não lançadas] }.
 */
export function mediaBimestre({ esquema, formula, faixas, notas }) {
  const disp = Number(formula?.nota_dispensa ?? 999);
  const valores = {};
  let dispensado = false;
  for (const [k, v] of Object.entries(notas || {})) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (n === disp) { dispensado = true; continue; }
    valores[k.toUpperCase()] = n; // valor completo (ex.: 7,78); o arredondamento é só da média
  }
  if (dispensado) return { bruta: null, nota: null, dispensado: true, faltando: [] };
  const f = compilarFormula(esquema.formula);
  const regra = esquema.regra_simulado || 'nenhuma';
  if (regra !== 'nenhuma') {
    // Regra do SAE: vazio conta como 0; o Sim. toma o lugar da nota-alvo
    // (a vazia; senão a menor positiva; se todas forem zero, a primeira). O zero lançado não é apagado.
    const sim = (esquema.sigla_simulado || 'SIM').toUpperCase();
    const alvos = f.siglas.filter((x) => x !== sim);
    const s = valores[sim];
    const nada = alvos.every((x) => valores[x] === undefined);
    if (nada && !s) return { bruta: null, nota: null, dispensado: false, faltando: alvos };
    const conta = { ...valores };
    const alvo = alvos.find((x) => conta[x] === undefined)
      ?? alvos.filter((x) => conta[x] > 0).sort((x, y) => conta[x] - conta[y])[0]
      ?? alvos[0];
    if (s !== undefined && alvo && (regra === 'substitui_menor_sempre' || s > (conta[alvo] ?? 0))) conta[alvo] = s;
    for (const x of alvos) if (conta[x] === undefined) conta[x] = 0;
    const bruta = f.calcular(conta);
    return { bruta: bruta === null ? null : r2(bruta), nota: bruta === null ? null : arrMedia(r2(bruta), formula, faixas), dispensado: false, faltando: alvos.filter((x) => valores[x] === undefined) };
  }
  const faltando = f.siglas.filter((x) => valores[x] === undefined);
  const bruta = f.calcular(valores);
  return { bruta: bruta === null ? null : r2(bruta), nota: bruta === null ? null : arrMedia(r2(bruta), formula, faixas), dispensado: false, faltando };
}

/**
 * Média Anual, Recuperação Final, Média Final e situação da disciplina.
 * fechadas: [n1..nN] (notas fechadas já arredondadas; null = não lançada) · finais: {rec1, rec2, conselho}
 * Enquanto o ano não fecha, a média anual divide pelo nº de fases lançadas (como o SAE mostra no boletim).
 */
export function mediaFinal({ fechadas, finais = {}, formula, faixas }) {
  const media = Number(formula.media), mpr = Number(formula.media_pos_rec), max = Number(formula.nota_maxima ?? 10);
  const lancadas = fechadas.filter((x) => x !== null && x !== undefined).map(Number);
  const nFases = Number(formula.num_fases) || 4;
  const completo = lancadas.length >= nFases;
  if (!lancadas.length) return { ma: null, mf: null, rec: null, completo: false, situacao: null };
  const soma = lancadas.reduce((a, b) => a + b, 0);
  const maBruta = formula.calc_media_anual === 'soma' ? soma : soma / lancadas.length;
  const ma = arrMedia(maBruta, formula, faixas);
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const rec1 = num(finais.rec1), rec2 = num(finais.rec2), conselho = num(finais.conselho);
  let mf = ma;
  let rec = null;
  if (ma < media && formula.regra_rec_final !== 'nenhuma') {
    const a = Number(formula.mf_a), b = Number(formula.mf_b), c = Number(formula.mf_c);
    if (formula.regra_rec_final === 'soma_e_substitui' || formula.regra_rec_final === 'formula') {
      // regra 50 do SAE: a 1ª recuperação entra em MF = (MA × a + Rec × b) ÷ c; a 2ª substitui a MF se for maior
      if (rec1 !== null) { rec = rec1; mf = Math.min(max, (ma * a + rec1 * b) / c); }
      if (formula.regra_rec_final === 'soma_e_substitui' && rec2 !== null && mf < mpr && rec2 > mf) { rec = rec2; mf = rec2; }
    } else if (formula.regra_rec_final === 'substitui_se_maior') {
      const r = [rec1, rec2].filter((x) => x !== null);
      if (r.length) { rec = Math.max(...r); mf = Math.max(ma, rec); }
    }
    mf = arrMedia(mf, formula, faixas);
  }
  if (conselho !== null) {
    const regra = formula.regra_conselho;
    if (regra === 'mf_igual_conselho') mf = conselho;
    else if (regra === 'conselho_mais_mf') mf = Math.min(max, mf + conselho);
    else if (regra === 'media_conselho_mf') mf = (conselho + mf) / 2;
    else if (regra === 'ma2_conselho') mf = (ma * 2 + conselho) / 3;
    if (regra !== 'ignorar') mf = arrMedia(mf, formula, faixas);
  }
  const corte = rec !== null ? mpr : media;
  return { ma, mf, rec, completo, situacao: completo ? (mf >= corte ? 'aprovado' : 'abaixo') : (mf >= media ? 'acima' : 'abaixo') };
}

export const ROTULO_RESULTADO = { aprovado: 'Aprovado(a)', aprovado_pp: 'Aprovado(a) com P.P.', reprovado: 'Reprovado(a)', conselho: 'Apr. Conselho de Classe', reprovado_falta: 'Reprovado(a) por falta', cursando: 'Cursando' };

/**
 * Resultado do aluno no ano. disciplinas: [{ mf, completo, dispensado }] · percFaltas: 0–100 (null = sem frequência)
 */
export function resultadoAluno({ disciplinas, percFaltas = null, formula }) {
  const validas = disciplinas.filter((d) => !d.dispensado);
  if (!validas.length || validas.some((d) => !d.completo)) return { codigo: 'cursando', abaixo: null };
  if (percFaltas !== null && percFaltas > Number(formula.perc_falta_reprova)) return { codigo: 'reprovado_falta', abaixo: null };
  const corte = Number(formula.media_pos_rec);
  const abaixo = validas.filter((d) => d.mf === null || d.mf < corte).length;
  if (!abaixo) return { codigo: 'aprovado', abaixo };
  return { codigo: abaixo <= Number(formula.qtd_abaixo_media) ? formula.resultado_ate : formula.resultado_acima, abaixo };
}

/** M. Classe: média simples das notas (arredondadas) da turma, com 2 casas. */
export const mediaClasse = (notas) => { const v = notas.filter((x) => x !== null && x !== undefined).map(Number); return v.length ? r2(v.reduce((a, b) => a + b, 0) / v.length) : null; };

/* ================= banco ================= */

/** Fórmula da turma (turmas.formula_id) ou a padrão do ano (ou a padrão mais recente antes dele). Com as faixas de arredondamento. */
export async function formulaDaTurma(t) {
  let f = t.formula_id ? await db('formulas_notas').where({ id: t.formula_id }).first() : null;
  if (!f) f = await db('formulas_notas').where({ padrao: true }).where('ano', '<=', t.ano).orderBy('ano', 'desc').first();
  if (!f) f = await db('formulas_notas').where({ padrao: true }).orderBy('ano').first();
  if (!f) throw new HttpError(409, 'Nenhuma fórmula de notas cadastrada.');
  const arrId = f.arredondamento_id || (await db('arredondamentos').where({ padrao: true }).first())?.id;
  const faixas = arrId ? await db('arredondamento_faixas').where({ arredondamento_id: arrId }).orderBy('ate') : [];
  return { formula: f, faixas };
}

/** Esquema da disciplina na turma: componente da turma → matriz da série → padrão do ano (ou o mais recente antes). */
export async function esquemaDaDisciplina(t, disciplinaId) {
  const comp = await db('turma_componentes').where({ turma_id: t.id, disciplina_id: disciplinaId }).first();
  const mat = await db('matriz_curricular').where({ ano: t.ano, disciplina_id: disciplinaId }).whereRaw('lower(serie) = lower(?)', [t.serie]).first();
  const id = comp?.esquema_id || mat?.esquema_id;
  let e = id ? await db('esquemas_notas').where({ id }).first() : null;
  if (!e) e = await db('esquemas_notas').where({ padrao: true }).where('ano', '<=', t.ano).orderBy('ano', 'desc').first();
  if (!e) e = await db('esquemas_notas').where({ padrao: true }).orderBy('ano').first();
  if (!e) throw new HttpError(409, 'Nenhum esquema de notas cadastrado.');
  const avaliacoes = await db('esquema_avaliacoes').where({ esquema_id: e.id }).orderBy('seq');
  return { ...e, avaliacoes };
}

/* ================= leitura das notas lançadas ================= */
const num = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Notas de uma turma × disciplina num bimestre, já com a M. Geral calculada pelo esquema e arredondada pela fórmula.
 * Devolve { esquema, formula, avaliacoes, porAluno: Map(aluno_id -> { valores: {avaliacao_id: n}, media, bruta, dispensado, faltando }), mediaClasse }.
 */
export async function notasBimestre(t, disciplinaId, bimestre, ctx = null) {
  const esquema = ctx?.esquema || await esquemaDaDisciplina(t, disciplinaId);
  const { formula, faixas } = ctx?.formula ? ctx : await formulaDaTurma(t);
  const rows = await db('diario_notas_parciais').where({ turma_id: t.id, disciplina_id: disciplinaId, bimestre });
  const porId = new Map(esquema.avaliacoes.map((a) => [a.id, a]));
  const porAluno = new Map();
  for (const r of rows) {
    if (!porId.has(r.avaliacao_id)) continue; // avaliação de outro esquema (o esquema da disciplina mudou depois)
    const e = porAluno.get(r.aluno_id) || { valores: {} };
    e.valores[r.avaliacao_id] = num(r.valor);
    porAluno.set(r.aluno_id, e);
  }
  for (const e of porAluno.values()) {
    const siglas = Object.fromEntries(Object.entries(e.valores).map(([id, v]) => [porId.get(Number(id)).sigla, v]));
    Object.assign(e, mediaBimestre({ esquema, formula, faixas, notas: siglas }));
    e.media = e.nota;
  }
  return { esquema, formula, faixas, avaliacoes: esquema.avaliacoes, porAluno, mediaClasse: mediaClasse([...porAluno.values()].map((x) => x.media)) };
}

/** Avaliações para a tela/PDF (sem dados internos). */
export const avaliacoesPublicas = (lista) => lista.map((a) => ({ id: a.id, seq: a.seq, sigla: a.sigla, nome: a.nome, tipo: a.tipo, valor_min: num(a.valor_min), valor_max: num(a.valor_max) }));

/**
 * Grava as notas parciais de um bimestre: linhas = [{ aluno_id, valores: { avaliacao_id: valor|'' } }].
 * Valida mínimo e máximo de cada avaliação (aceita o valor de dispensa). Vazio apaga a nota.
 */
export async function gravarParciais(t, disciplinaId, bimestre, linhas, { alunosValidos, nomes, usuarioId }) {
  const esquema = await esquemaDaDisciplina(t, disciplinaId);
  const { formula } = await formulaDaTurma(t);
  const disp = Number(formula.nota_dispensa);
  const porId = new Map(esquema.avaliacoes.map((a) => [a.id, a]));
  const ops = [];
  for (const l of Array.isArray(linhas) ? linhas : []) {
    const aluno_id = Number(l.aluno_id);
    if (!alunosValidos.includes(aluno_id)) throw new HttpError(400, 'Aluno que não pertence à turma.');
    for (const [k, bruto] of Object.entries(l.valores || {})) {
      const a = porId.get(Number(k));
      if (!a) throw new HttpError(400, 'Avaliação que não está no esquema desta disciplina.');
      const chave = { turma_id: t.id, disciplina_id: disciplinaId, bimestre, aluno_id, avaliacao_id: a.id };
      if (bruto === '' || bruto === null || bruto === undefined) { ops.push({ chave, del: true }); continue; }
      const v = Number(String(bruto).replace(',', '.'));
      const ok = Number.isFinite(v) && (v === disp || (v >= Number(a.valor_min) && v <= Number(a.valor_max)));
      if (!ok) throw new HttpError(400, `${a.nome} de ${nomes.get(aluno_id) || 'aluno'}: informe uma nota de ${String(num(a.valor_min)).replace('.', ',')} a ${String(num(a.valor_max)).replace('.', ',')}${disp ? ` (ou ${disp} para dispensa)` : ''}.`);
      ops.push({ chave, valor: Math.round(v * 100) / 100 });
    }
  }
  await db.transaction(async (trx) => {
    for (const o of ops) {
      if (o.del) await trx('diario_notas_parciais').where(o.chave).del();
      else await trx('diario_notas_parciais').insert({ ...o.chave, valor: o.valor, lancado_por: usuarioId || null })
        .onConflict(['turma_id', 'disciplina_id', 'bimestre', 'aluno_id', 'avaliacao_id']).merge({ valor: o.valor, lancado_por: usuarioId || null, updated_at: trx.fn.now() });
    }
  });
  return { alteradas: ops.length };
}
