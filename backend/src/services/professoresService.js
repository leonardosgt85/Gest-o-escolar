// Quem dá aula em cada turma e quem substitui em um dia. É daqui que o Diário de Classe tira o acesso do professor.
import { db } from '../db.js';
import { HttpError } from '../util.js';
import { dataValida, diaSemana, hojeIso, versaoDaGrade } from './calendarioService.js';
import { compararSerie } from './series.js';

const dataBr = (iso) => String(iso).split('-').reverse().join('/');
const nomeTurma = (t) => `${t.serie} ${t.nome}`;
const chave = (t, d) => `${t}-${d}`;
const inteiro = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);

/** Disciplinas de cada turma: as da matriz da série mais as que são só dela. */
export const disciplinasDasTurmas = (trx = db) => trx.select('t.id as turma_id', 'm.disciplina_id').from('turmas as t')
  .join('matriz_curricular as m', (j) => j.on('m.ano', 't.ano').andOn(trx.raw('lower(m.serie) = lower(t.serie)')))
  .union(trx.select('turma_id', 'disciplina_id').from('turma_componentes'));

const turmasDoAno = async (ano, trx = db) => (await trx('turmas').where({ ano, ativo: true }).select('id', 'ano', 'serie', 'nome', 'turno', 'horario_aula_id'))
  .sort((a, b) => compararSerie(a.serie, b.serie) || a.nome.localeCompare(b.nome, 'pt-BR') || a.turno.localeCompare(b.turno, 'pt-BR'));

/* ---------- grade que vale numa data ---------- */
async function gradesEm(turmas, iso, trx = db) {
  const linhas = turmas.length ? await trx('grade_horaria').whereIn('turma_id', turmas.map((t) => t.id)) : [];
  const por = new Map();
  for (const g of linhas) { if (!por.has(g.turma_id)) por.set(g.turma_id, new Map()); const v = por.get(g.turma_id); if (!v.has(g.vigente_desde)) v.set(g.vigente_desde, []); v.get(g.vigente_desde).push(g); }
  return new Map([...por].map(([id, v]) => [id, versaoDaGrade(v, iso)]));
}
async function relogio(turmas, trx = db) {
  const ids = [...new Set(turmas.map((t) => t.horario_aula_id).filter(Boolean))];
  const tempos = ids.length ? await trx('horarios_aula_tempos').whereIn('horario_id', ids) : [];
  const m = new Map(tempos.map((x) => [chave(x.horario_id, x.aula), [String(x.inicio).slice(0, 5), String(x.fim).slice(0, 5)]]));
  return (t, aula) => m.get(chave(t.horario_aula_id, aula)) || null;
}
/** Duas aulas no mesmo dia batem? Pelo relógio quando as duas têm horário; senão, mesmo turno e mesma aula. */
export const batem = (a, b) => a.dia === b.dia && (a.hora && b.hora ? a.hora[0] < b.hora[1] && b.hora[0] < a.hora[1] : a.turno === b.turno && a.aula === b.aula);

const DIAS = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
/** O mesmo professor em duas turmas na mesma hora. */
export async function choques(ano, { turmaId = null } = {}) {
  const turmas = await turmasDoAno(ano); const porId = new Map(turmas.map((t) => [t.id, t]));
  const hoje = hojeIso(); const ref = hoje.slice(0, 4) === String(ano) ? hoje : hoje < `${ano}-01-01` ? `${ano}-01-01` : `${ano}-12-31`;
  const [grades, hora, vinc] = await Promise.all([gradesEm(turmas, ref), relogio(turmas), db('turma_professores').whereIn('turma_id', turmas.map((t) => t.id)).whereNull('ate')]);
  const quem = new Map(vinc.map((v) => [chave(v.turma_id, v.disciplina_id), v.usuario_id]));
  const nomes = new Map((await db('usuarios').whereIn('id', vinc.map((v) => v.usuario_id)).select('id', 'nome_completo')).map((u) => [u.id, u.nome_completo]));
  const aulas = new Map();
  for (const [id, linhas] of grades) for (const g of linhas) {
    const u = quem.get(chave(id, g.disciplina_id)); if (!u) continue;
    if (!aulas.has(u)) aulas.set(u, []);
    aulas.get(u).push({ turma: porId.get(id), turno: porId.get(id).turno, dia: g.dia_semana, aula: g.aula, hora: hora(porId.get(id), g.aula) });
  }
  const pares = new Map(); // um aviso por professor e par de turmas, com os dias dentro
  for (const [u, l] of aulas) for (let i = 0; i < l.length; i += 1) for (let j = i + 1; j < l.length; j += 1) {
    if (l[i].turma.id === l[j].turma.id || !batem(l[i], l[j]) || (turmaId && ![l[i].turma.id, l[j].turma.id].includes(turmaId))) continue;
    const [a, b] = [l[i], l[j]].sort((x, y) => x.turma.id - y.turma.id); const k = `${u}|${a.turma.id}|${b.turma.id}`;
    if (!pares.has(k)) pares.set(k, { texto: `${nomes.get(u)} está em ${nomeTurma(a.turma)} e ${nomeTurma(b.turma)}`, dias: new Map() });
    const d = pares.get(k).dias; d.set(a.dia, [...new Set([...(d.get(a.dia) || []), a.aula])].sort((x, y) => x - y));
  }
  return [...pares.values()].map((p) => `${p.texto}: ${[...p.dias].sort((x, y) => x[0] - y[0]).map(([d, n]) => `${DIAS[d]} (${n.map((x) => `${x}ª`).join(', ')})`).join(', ')}.`);
}

/* ---------- professor de cada turma ---------- */
export async function anos() {
  const l = await db('turmas as t').leftJoin('anos_letivos as a', 'a.ano', 't.ano').where({ 't.ativo': true }).groupBy('t.ano', 'a.ativo').orderBy('t.ano', 'desc').select('t.ano', 'a.ativo as aberto');
  const abre = l.find((x) => x.aberto); // vem primeiro; o resto segue do mais novo para o mais antigo
  return abre ? [abre, ...l.filter((x) => x !== abre)] : l;
}
export async function quadro(ano) {
  const turmas = await turmasDoAno(ano); const ids = turmas.map((t) => t.id);
  const [disc, vinc, profs, disciplinas, grades, anterior, avisos] = await Promise.all([
    db.from(disciplinasDasTurmas().as('x')).whereIn('turma_id', ids),
    db('turma_professores as v').join('usuarios as u', 'u.id', 'v.usuario_id').whereIn('v.turma_id', ids).whereNull('v.ate').select('v.turma_id', 'v.disciplina_id', 'v.usuario_id', 'u.nome_completo as nome', db.raw("(u.situacao <> 'Ativo' or not u.professor) as inativo")),
    db('usuarios as u').where({ 'u.situacao': 'Ativo', 'u.professor': true }).orderByRaw('lower(u.nome_completo)').select('u.id', 'u.nome_completo as nome', db.raw("coalesce((select array_agg(ud.disciplina_id) from usuario_disciplinas ud where ud.usuario_id = u.id), '{}') as disciplinas")),
    db('disciplinas').orderBy('nome').select('id', 'nome', 'sigla', 'ativo'),
    ids.length ? db('grade_horaria').whereIn('turma_id', ids).distinct('turma_id').pluck('turma_id') : [],
    db('matriz_curricular').where('ano', '<', ano).max('ano as ano').first(),
    choques(ano),
  ]);
  const ativas = new Set(disciplinas.filter((d) => d.ativo).map((d) => d.id));
  return {
    ano, disciplinas, professores: profs, vinculos: vinc, choques: avisos, matriz_anterior: anterior?.ano || null,
    turmas: turmas.map((t) => ({ id: t.id, serie: t.serie, nome: t.nome, turno: t.turno, horario: !!t.horario_aula_id, grade: grades.includes(t.id), disciplinas: disc.filter((x) => x.turma_id === t.id && ativas.has(x.disciplina_id)).map((x) => x.disciplina_id) })),
  };
}

const lancou = async (trx, v) => !!(await trx('diario_aulas').where({ turma_id: v.turma_id, disciplina_id: v.disciplina_id, registrado_por: v.usuario_id }).first('id'))
  || !!(await trx('diario_notas_parciais').where({ turma_id: v.turma_id, disciplina_id: v.disciplina_id, lancado_por: v.usuario_id }).first('aluno_id'));
/** Deixa a turma. Quem já lançou continua vendo, só para consulta. */
async function sair(trx, v) {
  if (await lancou(trx, v)) await trx('turma_professores').where({ id: v.id }).update({ ate: hojeIso(), updated_at: new Date() });
  else await trx('turma_professores').where({ id: v.id }).del();
}
/** A grade mostra o professor da turma: vale para a versão de agora e as futuras; as passadas ficam como foram. */
async function acertarGrade(trx, turmaId, disciplinaId, usuarioId) {
  const hoje = hojeIso(); const versoes = (await trx('grade_horaria').where({ turma_id: turmaId }).distinct('vigente_desde').pluck('vigente_desde')).sort();
  const atual = versoes.filter((v) => v <= hoje).at(-1) || versoes[0];
  if (atual) await trx('grade_horaria').where({ turma_id: turmaId, disciplina_id: disciplinaId }).where('vigente_desde', '>=', atual).update({ professor_id: usuarioId });
}

/** itens: [{ turma_id, disciplina_id, usuario_id | null }] */
export async function definir(itens, porId) {
  const lista = (Array.isArray(itens) ? itens : []).map((i) => ({ turma_id: inteiro(i?.turma_id), disciplina_id: inteiro(i?.disciplina_id), usuario_id: i?.usuario_id ? inteiro(i.usuario_id) : null }));
  if (!lista.length || lista.length > 500 || lista.some((i) => !i.turma_id || !i.disciplina_id)) throw new HttpError(400, 'Informe a turma e a disciplina.');
  if (new Set(lista.map((i) => chave(i.turma_id, i.disciplina_id))).size !== lista.length) throw new HttpError(400, 'Cada disciplina da turma tem um só professor.');
  await db.transaction(async (trx) => {
    const turmas = await trx('turmas').whereIn('id', lista.map((i) => i.turma_id)).orderBy('id').forUpdate(); // duas pessoas gravando a mesma turma: uma de cada vez
    const naTurma = new Set((await trx.from(disciplinasDasTurmas(trx).as('x')).whereIn('turma_id', turmas.map((t) => t.id))).map((x) => chave(x.turma_id, x.disciplina_id)));
    const profs = new Set(await trx('usuarios').whereIn('id', lista.map((i) => i.usuario_id).filter(Boolean)).where({ situacao: 'Ativo', professor: true }).pluck('id'));
    for (const i of lista) {
      if (i.usuario_id && !naTurma.has(chave(i.turma_id, i.disciplina_id))) throw new HttpError(409, 'Esta disciplina não está na matriz da turma.');
      if (i.usuario_id && !profs.has(i.usuario_id)) throw new HttpError(400, 'Professor não encontrado ou inativo.');
      const onde = { turma_id: i.turma_id, disciplina_id: i.disciplina_id };
      const atual = await trx('turma_professores').where(onde).whereNull('ate').first();
      if ((atual?.usuario_id || null) === i.usuario_id) continue;
      if (atual) await sair(trx, atual);
      if (i.usuario_id) {
        await trx('turma_professores').insert({ ...onde, usuario_id: i.usuario_id, criado_por: porId }).onConflict(['turma_id', 'disciplina_id', 'usuario_id']).merge({ ate: null, updated_at: new Date() });
        await trx('usuario_disciplinas').insert({ usuario_id: i.usuario_id, disciplina_id: i.disciplina_id }).onConflict(['usuario_id', 'disciplina_id']).ignore();
      }
      await acertarGrade(trx, i.turma_id, i.disciplina_id, i.usuario_id);
    }
  });
}
export const professorDa = async (turmaId, trx = db) => new Map((await trx('turma_professores').where({ turma_id: turmaId }).whereNull('ate')).map((v) => [v.disciplina_id, v.usuario_id]));

/** Tirar a disciplina (ou o "É professor") de alguém que está com turma deixaria a turma sem ninguém, sem aviso. */
export async function largarDisciplinas(trx, usuarioId, ficam) {
  const v = await trx('turma_professores as v').join('turmas as t', 't.id', 'v.turma_id').join('disciplinas as d', 'd.id', 'v.disciplina_id')
    .where({ 'v.usuario_id': usuarioId }).whereNull('v.ate').whereNotIn('v.disciplina_id', ficam).select('v.*', 't.ano', 't.serie', 't.nome', 't.ativo', 'd.nome as disciplina');
  const naTurma = new Set((v.length ? await trx.from(disciplinasDasTurmas(trx).as('x')).whereIn('turma_id', v.map((x) => x.turma_id)) : []).map((x) => chave(x.turma_id, x.disciplina_id)));
  const agora = v.filter((x) => x.ativo && naTurma.has(chave(x.turma_id, x.disciplina_id)) && x.ano >= Number(hojeIso().slice(0, 4)));
  if (agora.length) throw new HttpError(409, `Esta pessoa dá aula de ${agora.slice(0, 4).map((x) => `${x.disciplina} em ${nomeTurma(x)} (${x.ano})`).join(', ')}${agora.length > 4 ? ` e mais ${agora.length - 4}` : ''}. Troque o professor em Disciplinas e professores e grave de novo.`);
  for (const x of v) await sair(trx, x);
}

/** Leva os professores de um ano para o outro, na turma de mesma série, nome e turno. Só onde ainda não há ninguém. */
export async function copiarProfessores(trx, de, para, porId) {
  const r = await trx.raw(`INSERT INTO turma_professores (turma_id, disciplina_id, usuario_id, criado_por)
    SELECT n.id, v.disciplina_id, v.usuario_id, ? FROM turma_professores v JOIN turmas o ON o.id = v.turma_id AND o.ano = ? AND o.ativo
    JOIN turmas n ON n.ano = ? AND n.ativo AND lower(n.serie) = lower(o.serie) AND lower(n.nome) = lower(o.nome) AND n.turno = o.turno
    JOIN usuarios u ON u.id = v.usuario_id AND u.professor AND u.situacao = 'Ativo'
    WHERE v.ate IS NULL AND (n.id, v.disciplina_id) IN (${disciplinasDasTurmas(trx).toString()}) ON CONFLICT DO NOTHING RETURNING id`, [porId, de, para]);
  return r.rows.length;
}

/* ---------- substituição por um dia ---------- */
const valendo = (q, hoje) => q.where('s.data', '<=', hoje).where('s.acesso_ate', '>=', hoje);
/** Dias em que este usuário substitui nesta turma e disciplina, com o acesso aberto agora. */
export const diasDeSubstituto = async (usuarioId, turmaId, disciplinaId) => valendo(db('diario_substituicoes as s').leftJoin('usuarios as u', 'u.id', 's.titular_id')
  .where({ 's.substituto_id': usuarioId, 's.turma_id': turmaId, 's.disciplina_id': disciplinaId }), hojeIso()).orderBy('s.data').select('s.data', 's.acesso_ate', 'u.nome_completo as titular');
export const temSubstituicao = async (usuarioId) => !!(await valendo(db('diario_substituicoes as s').where({ 's.substituto_id': usuarioId }), hojeIso()).first('s.id'));

const lerSubs = () => db('diario_substituicoes as s').join('turmas as t', 't.id', 's.turma_id').join('disciplinas as d', 'd.id', 's.disciplina_id')
  .join('usuarios as sb', 'sb.id', 's.substituto_id').leftJoin('usuarios as ti', 'ti.id', 's.titular_id').leftJoin('usuarios as cr', 'cr.id', 's.criado_por')
  .select('s.id', 's.turma_id', 's.disciplina_id', 's.data', 's.acesso_ate', 's.motivo', 's.titular_id', 's.substituto_id', 't.serie', 't.nome as turma', 't.turno', 'd.nome as disciplina', 'sb.nome_completo as substituto', 'ti.nome_completo as titular', 'cr.nome_completo as por',
    db.raw('exists (select 1 from diario_aulas a where a.turma_id = s.turma_id and a.disciplina_id = s.disciplina_id and a.data = s.data) as chamada'));
/** Para o próprio substituto: o que está aberto agora e o que vem nos próximos dias. */
export async function minhasSubstituicoes(usuarioId) {
  const hoje = hojeIso();
  return (await lerSubs().where({ 's.substituto_id': usuarioId }).where('s.acesso_ate', '>=', hoje).orderBy(['s.data', 't.serie', 't.nome']).limit(60)).map((s) => ({ ...s, aberta: s.data <= hoje }));
}
export async function substituicoes({ passadas = false } = {}) {
  const hoje = hojeIso();
  const q = lerSubs();
  if (passadas) q.where('s.acesso_ate', '<', hoje).orderBy('s.data', 'desc').limit(200); else q.where('s.acesso_ate', '>=', hoje).orderBy('s.data');
  return (await q).map((s) => ({ ...s, aberta: s.data <= hoje && s.acesso_ate >= hoje }));
}

function exigeDia(v) {
  if (!dataValida(v)) throw new HttpError(400, 'Informe o dia da substituição.');
  return v;
}
/** As aulas do professor naquele dia. Com grade, só as do dia da semana; sem grade, todas as turmas dele, para a escola escolher. */
export async function aulasDoDia(usuarioId, dia) {
  exigeDia(dia);
  const v = await db('turma_professores as v').join('turmas as t', 't.id', 'v.turma_id').join('disciplinas as d', 'd.id', 'v.disciplina_id')
    .where({ 'v.usuario_id': inteiro(usuarioId), 't.ano': Number(dia.slice(0, 4)), 't.ativo': true }).whereNull('v.ate')
    .select('v.turma_id', 'v.disciplina_id', 't.serie', 't.nome as turma', 't.turno', 'd.nome as disciplina');
  const grades = await gradesEm(v.map((x) => ({ id: x.turma_id })), dia);
  const ja = new Map((await db('diario_substituicoes as s').join('usuarios as u', 'u.id', 's.substituto_id').where({ 's.data': dia }).select('s.turma_id', 's.disciplina_id', 'u.nome_completo')).map((s) => [chave(s.turma_id, s.disciplina_id), s.nome_completo]));
  return v.map((x) => {
    const g = grades.get(x.turma_id); const aulas = (g || []).filter((l) => l.dia_semana === diaSemana(dia) && l.disciplina_id === x.disciplina_id).map((l) => l.aula).sort((a, b) => a - b);
    return { ...x, tem_grade: !!g, aulas, tem_aula: !g || aulas.length > 0, substituto: ja.get(chave(x.turma_id, x.disciplina_id)) || null };
  }).sort((a, b) => compararSerie(a.serie, b.serie) || a.turma.localeCompare(b.turma, 'pt-BR') || a.disciplina.localeCompare(b.disciplina, 'pt-BR'));
}
function exigePrazo(ate, dia) {
  const hoje = hojeIso(); const v = ate || (dia > hoje ? dia : hoje);
  if (!dataValida(v) || v < dia) throw new HttpError(400, 'O acesso precisa valer pelo menos até o dia da substituição.');
  if (v < hoje) throw new HttpError(400, 'O prazo de acesso já passou.');
  if ((Date.parse(v) - Date.parse(dia > hoje ? dia : hoje)) / 864e5 > 7) throw new HttpError(400, 'O acesso do substituto pode ficar aberto por até 7 dias.');
  return v;
}
export async function criarSubstituicao(b, porId) {
  const dia = exigeDia(b?.data); const ate = exigePrazo(b.acesso_ate, dia); const sub = inteiro(b.substituto_id);
  const itens = (Array.isArray(b.itens) ? b.itens : []).map((i) => ({ turma_id: inteiro(i?.turma_id), disciplina_id: inteiro(i?.disciplina_id) }));
  if (!itens.length || itens.length > 40 || itens.some((i) => !i.turma_id || !i.disciplina_id)) throw new HttpError(400, 'Marque pelo menos uma turma.');
  if (!sub || !(await db('usuarios').where({ id: sub, situacao: 'Ativo' }).first('id'))) throw new HttpError(400, 'Escolha quem vai substituir.');
  await db.transaction(async (trx) => {
    for (const i of itens) {
      const t = await trx('turmas').where({ id: i.turma_id }).first();
      if (!t || String(t.ano) !== dia.slice(0, 4)) throw new HttpError(400, 'O dia precisa estar dentro do ano letivo da turma.');
      const titular = await trx('turma_professores').where(i).whereNull('ate').first();
      if (!titular) throw new HttpError(409, `${nomeTurma(t)} ainda não tem professor nesta disciplina.`);
      if (titular.usuario_id === sub) throw new HttpError(400, 'O substituto precisa ser outra pessoa.');
      const r = await trx('diario_substituicoes').insert({ ...i, data: dia, acesso_ate: ate, titular_id: titular.usuario_id, substituto_id: sub, motivo: String(b.motivo || '').trim().slice(0, 200) || null, criado_por: porId }).onConflict(['turma_id', 'disciplina_id', 'data']).ignore().returning('id');
      if (!r.length) throw new HttpError(409, `${nomeTurma(t)} já tem substituto em ${dataBr(dia)}. Cancele o anterior antes.`);
    }
  });
  return { avisos: await choquesDoSubstituto(sub, dia, itens) };
}
/** O substituto tem aula própria na mesma hora? Só avisa. */
async function choquesDoSubstituto(sub, dia, itens) {
  const minhas = await db('turma_professores').where({ usuario_id: sub }).whereNull('ate');
  const turmas = await db('turmas').whereIn('id', [...itens, ...minhas].map((x) => x.turma_id)).where({ ano: Number(dia.slice(0, 4)), ativo: true }); const porId = new Map(turmas.map((t) => [t.id, t]));
  const [grades, hora] = await Promise.all([gradesEm(turmas, dia), relogio(turmas)]);
  const aulas = (l) => l.flatMap((x) => (grades.get(x.turma_id) || []).filter((g) => g.disciplina_id === x.disciplina_id && g.dia_semana === diaSemana(dia)).map((g) => { const t = porId.get(x.turma_id); return { turma: t, turno: t.turno, dia: g.dia_semana, aula: g.aula, hora: hora(t, g.aula) }; }));
  const novas = aulas(itens); const out = new Set();
  for (const a of aulas(minhas)) for (const n of novas) if (a.turma.id !== n.turma.id && batem(a, n)) out.add(`O substituto já dá aula em ${nomeTurma(a.turma)} na mesma hora de ${nomeTurma(n.turma)} (${n.aula}ª aula).`);
  return [...out];
}
export async function prorrogar(id, ate) {
  const s = await db('diario_substituicoes').where({ id }).first();
  if (!s) throw new HttpError(404, 'Substituição não encontrada.');
  await db('diario_substituicoes').where({ id }).update({ acesso_ate: exigePrazo(ate, s.data), updated_at: new Date() });
}
/** Cancelar fecha o acesso na hora. A chamada que já foi lançada continua no diário. */
export async function cancelarSubstituicao(id) {
  if (!(await db('diario_substituicoes').where({ id }).del())) throw new HttpError(404, 'Substituição não encontrada.');
}
/** Quem pode substituir: professores primeiro, depois os demais usuários ativos. Ninguém vira professor por isso. */
export const candidatos = () => db('usuarios').where({ situacao: 'Ativo' }).orderBy('professor', 'desc').orderByRaw('lower(nome_completo)').select('id', 'nome_completo as nome', 'cargo', 'professor');
