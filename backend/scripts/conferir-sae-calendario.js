// Conferência registro a registro: dados do SAE (import/sae_calendario_matriz.seed.json) × banco, depois do seed 020.
// Uso (pasta backend):  node scripts/conferir-sae-calendario.js
// Sai com código 1 se algum registro do SAE não estiver no banco como no arquivo. As linhas com "·" são avisos de
// qualidade dos dados do próprio SAE (não impedem o uso) e não contam para o código de saída.
// Turma/matriz já existentes no CSM antes do seed prevalecem (o seed não sobrescreve): aparecem como divergência
// para você conferir, e não como erro do seed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from '../src/db.js';
import { chaveTxt } from '../src/services/series.js';
const J = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../import/sae_calendario_matriz.seed.json'), 'utf8'));
const linhas = (b) => b.linhas.map((l) => Object.fromEntries(b.colunas.map((c, i) => [c, l[i]])));
const iso = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : d);
const hm = (t) => (t ? String(t).slice(0, 5) : t);
const res = []; const ok = (nome, erros, total) => res.push({ conferencia: nome, registros: total, divergencias: erros.length, exemplo: erros[0] || '' });
// Mesma correspondência do seed 020 (SERIE_MAP) e séries usadas pela escola no CSM: manter iguais.
const SERIE_MAP = { 'Berçário': 'Berçário', 'Mini Maternal': 'Maternal I', 'Maternal': 'Maternal II', 'Nível I': 'Nível I', 'Nível II': 'Nível II', '1º ano Ens.Fund.': '1º ano', '2º ano Ens.Fund.': '2º ano', '3º ano Ens.Fund.': '3º ano', '4º ano Ens.Fund.': '4º ano', '5º ano Ens.Fund.': '5º ano', '6º ano Ens.Fund.': '6º ano', '7º ano Ens.Fund.': '7º ano', '8º ano Ens.Fund.': '8º ano', '9º ano Ens.Fund.': '9º ano', '1º ano Ens. Médio': '1ª série', '2º ano Ens. Médio': '2ª série', '3º ano Ens. Médio': '3ª série' };
const SERIES = ['Berçário', 'Maternal I', 'Maternal II', 'Nível I', 'Nível II', '1º ano', '2º ano', '3º ano', '4º ano', '5º ano', '6º ano', '7º ano', '8º ano', '9º ano', '1ª série', '2ª série', '3ª série'];

// mapas id_sae -> id
const cal = new Map((await db('calendarios')).map((r) => [r.id_sae, r]));
const hor = new Map((await db('horarios_aula')).map((r) => [r.id_sae, r]));
const dis = new Map((await db('disciplinas')).map((r) => [r.id_sae, r]));
const tur = new Map((await db('turmas').whereNotNull('id_sae')).map((r) => [r.id_sae, r]));

let e = [];
const leg = new Map((await db('calendario_legendas')).map((r) => [r.sigla, r]));
for (const l of J.calendario_legendas) { const b = leg.get(l.sigla); for (const k of Object.keys(l)) if (!b || b[k] !== l[k]) e.push(`legenda ${l.sigla}.${k}`); }
ok('Legendas (todos os campos)', e, J.calendario_legendas.length);

e = [];
for (const c of J.calendarios) { const b = cal.get(c.id_sae); if (!b) { e.push(`calendário ${c.id_sae} ausente`); continue; } for (const k of Object.keys(c)) if ((k.startsWith('data') ? iso(b[k]) : b[k]) !== c[k]) e.push(`calendário ${c.id_sae}.${k}: banco=${b[k]} json=${c[k]}`); }
ok('Calendários (todos os campos)', e, J.calendarios.length);

e = []; const diasJ = linhas(J.calendario_dias); const foraPeriodo = []; const letivoDiverge = [];
const diasB = new Map((await db('calendario_dias as d').join('calendarios as c', 'c.id', 'd.calendario_id').select('c.id_sae', 'd.data', 'd.legenda', 'd.letivo')).map((r) => [`${r.id_sae}|${iso(r.data)}`, r]));
for (const d of diasJ) {
  const b = diasB.get(`${d.calendario_id_sae}|${d.data}`);
  if (!b) e.push(`dia ${d.calendario_id_sae} ${d.data} ausente`); else if (b.legenda !== d.legenda || b.letivo !== d.letivo) e.push(`dia ${d.calendario_id_sae} ${d.data}`);
  const c = J.calendarios.find((x) => x.id_sae === d.calendario_id_sae); if (d.data < c.data_inicio || d.data > c.data_fim) foraPeriodo.push(`${d.calendario_id_sae} ${d.data}`);
  if (leg.get(d.legenda).letivo !== d.letivo) letivoDiverge.push(`${d.calendario_id_sae} ${d.data} ${d.legenda}`);
}
if (diasB.size !== diasJ.length) e.push(`banco tem ${diasB.size} dias, JSON ${diasJ.length}`);
ok('Dias do calendário (data, legenda, letivo)', e, diasJ.length);
ok('  · dia dentro do período do calendário', foraPeriodo, diasJ.length);
ok('  · letivo do dia = letivo da legenda', letivoDiverge, diasJ.length);

e = [];
for (const h of J.horarios_aula) { const b = hor.get(h.id_sae); for (const k of Object.keys(h)) if (!b || b[k] !== h[k]) e.push(`horário ${h.id_sae}.${k}`); }
const temposB = await db('horarios_aula_tempos as t').join('horarios_aula as h', 'h.id', 't.horario_id').select('h.id_sae', 't.*');
for (const t of J.horarios_aula_tempos) { const b = temposB.find((x) => x.id_sae === t.horario_id_sae && x.aula === t.aula); if (!b || hm(b.inicio) !== t.inicio || hm(b.fim) !== t.fim || b.intervalo_apos !== t.intervalo_apos) e.push(`tempo ${t.horario_id_sae}/${t.aula}`); }
if (temposB.length !== J.horarios_aula_tempos.length) e.push('quantidade de tempos');
ok('Horários e tempos', e, J.horarios_aula.length + J.horarios_aula_tempos.length);

e = []; const grafia = [];
// a disciplina que já existia no CSM fica com o nome/sigla do CSM (o seed só liga pelo id_sae): grafia diferente é aviso, não erro
for (const d of J.disciplinas) {
  const b = dis.get(d.id_sae);
  if (!b || chaveTxt(b.nome) !== chaveTxt(d.nome)) e.push(`disciplina ${d.id_sae} ${d.nome}${b ? ` × ${b.nome}` : ' (não ligada)'}`);
  else if (b.nome !== d.nome || (b.sigla ?? null) !== d.sigla) grafia.push(`${b.nome} (CSM) × ${d.nome} (SAE)`);
}
ok('Disciplinas (ligadas pelo código do SAE, mesmo nome)', e, J.disciplinas.length);
ok('  · grafia/sigla do CSM diferente da do SAE', grafia, J.disciplinas.length);

e = []; const semSerie = [];
for (const t of J.turmas) {
  const b = tur.get(t.id_sae); if (!b) { e.push(`turma ${t.id_sae} ausente`); continue; }
  const serie = SERIE_MAP[t.serie_sae]; if (!SERIES.includes(b.serie)) semSerie.push(`${t.id_sae}: ${b.serie}`);
  const esp = { ano: t.ano, serie, turno: t.turno, ativo: t.ativo, data_inicio: t.data_inicio, data_fim: t.data_fim, minutos_hora_aula: t.minutos_hora_aula ?? 45,
    calendario_id: t.calendario_id_sae ? cal.get(t.calendario_id_sae).id : null, horario_aula_id: t.horario_aula_id_sae ? hor.get(t.horario_aula_id_sae).id : null };
  for (const [k, v] of Object.entries(esp)) { const bv = k.startsWith('data') ? iso(b[k]) : b[k]; if (bv !== v) e.push(`turma ${t.id_sae}.${k}: banco=${bv} json=${v}`); }
  if (b.nome !== t.nome && b.nome !== `${t.nome} (${t.id_sae})`) e.push(`turma ${t.id_sae}.nome: ${b.nome} × ${t.nome}`);
}
ok('Turmas (ano, série, nome, turno, vínculos, datas, minutos, ativo)', e, J.turmas.length);
ok('  · série da turma está na lista SERIES do CSM', semSerie, J.turmas.length);

e = [];
const fasesB = await db('calendario_fases as f').join('calendarios as c', 'c.id', 'f.calendario_id').leftJoin('turmas as t', 't.id', 'f.turma_id').select('c.id_sae as cal', 't.id_sae as tur', 'f.*');
for (const f of J.calendario_fases) { const b = fasesB.find((x) => x.cal === f.calendario_id_sae && (x.tur ?? null) === f.turma_id_sae && x.numero === f.numero); if (!b || iso(b.inicio) !== f.inicio || (b.fim ? iso(b.fim) : null) !== f.fim || b.nome !== f.nome) e.push(`fase ${f.calendario_id_sae}/${f.turma_id_sae}/${f.numero}`); }
if (fasesB.length !== J.calendario_fases.length) e.push('quantidade de fases');
ok('Fases (bimestres)', e, J.calendario_fases.length);

e = [];
const matB = await db('matriz_curricular as m').join('disciplinas as d', 'd.id', 'm.disciplina_id').select('m.*', 'd.id_sae as dsae');
for (const m of J.matriz_curricular) { const s = SERIE_MAP[m.serie_sae]; const b = matB.find((x) => x.ano === m.ano && x.serie.toLowerCase() === s.toLowerCase() && x.dsae === m.disciplina_id_sae);
  if (!b || b.carga_horaria !== m.carga_horaria || (b.aulas_semana ?? null) !== m.aulas_semana || JSON.stringify(b.dias_semana) !== JSON.stringify(m.dias_semana || []) || b.unidade_ch !== 'hora_aula') e.push(`matriz ${m.ano} ${s} disc ${m.disciplina_id_sae}`); }
// linhas que existem só no CSM: anos fora do SAE (ex.: 2027) são normais; nos anos do SAE, aparecem como aviso para conferir
const anosSae = new Set(J.matriz_curricular.map((m) => m.ano));
const chavesSae = new Set(J.matriz_curricular.map((m) => `${m.ano}|${SERIE_MAP[m.serie_sae].toLowerCase()}|${m.disciplina_id_sae}`));
const soCsm = matB.filter((b) => anosSae.has(b.ano) && !chavesSae.has(`${b.ano}|${b.serie.toLowerCase()}|${b.dsae}`));
const nomesD = new Map((await db('disciplinas').select('id', 'nome')).map((d) => [d.id, d.nome]));
ok('Matriz curricular (C.H., aulas/semana, dias, unidade)', e, J.matriz_curricular.length);
ok('  · linhas só do CSM nos anos do SAE', soCsm.map((b) => `${b.ano} ${b.serie} ${nomesD.get(b.disciplina_id)}`), matB.length);

e = [];
const compB = await db('turma_componentes as c').join('turmas as t', 't.id', 'c.turma_id').join('disciplinas as d', 'd.id', 'c.disciplina_id').select('c.*', 't.id_sae as tsae', 'd.id_sae as dsae');
for (const c of J.turma_componentes) { const b = compB.find((x) => x.tsae === c.turma_id_sae && x.dsae === c.disciplina_id_sae); if (!b || b.carga_horaria !== c.carga_horaria || (b.aulas_semana ?? null) !== c.aulas_semana || b.tipo !== c.tipo) e.push(`componente ${c.turma_id_sae}/${c.disciplina_id_sae}`); }
if (compB.length !== J.turma_componentes.length) e.push('quantidade');
ok('Componentes da turma', e, J.turma_componentes.length);

e = []; const semTempo = [];
const gradeB = new Map((await db('grade_horaria as g').join('turmas as t', 't.id', 'g.turma_id').join('disciplinas as d', 'd.id', 'g.disciplina_id').select('g.*', 't.id_sae as tsae', 'd.id_sae as dsae', 't.horario_aula_id')).map((r) => [`${r.tsae}|${r.dia_semana}|${r.aula}|${iso(r.vigente_desde)}`, r]));
const temposPorHor = new Map(); for (const t of temposB) { if (!temposPorHor.has(t.horario_id)) temposPorHor.set(t.horario_id, new Set()); temposPorHor.get(t.horario_id).add(t.aula); }
const gJ = linhas(J.grade_horaria);
for (const g of gJ) { const b = gradeB.get(`${g.turma_id_sae}|${g.dia_semana}|${g.aula}|${g.vigente_desde}`); if (!b || b.dsae !== g.disciplina_id_sae) e.push(`grade ${g.turma_id_sae} d${g.dia_semana} a${g.aula}`);
  else if (!b.horario_aula_id || !temposPorHor.get(b.horario_aula_id)?.has(b.aula)) semTempo.push(`turma ${g.turma_id_sae} aula ${g.aula}`); }
if (gradeB.size !== gJ.length) e.push('quantidade');
ok('Grade semanal', e, gJ.length);
ok('  · aula da grade existe no horário da turma', [...new Set(semTempo.map((x) => x.split(' aula')[0]))], gJ.length);

// aceites da etapa 2
const c6 = cal.get(6); const n6 = await db('calendario_dias').where({ calendario_id: c6.id }).select(db.raw('count(*)::int n, count(*) filter (where letivo)::int l')).first();
const t706 = tur.get(706);
const g706 = await db('grade_horaria').where({ turma_id: t706.id }).count('* as n').first();
const c706 = await db('turma_componentes').where({ turma_id: t706.id }).count('* as n').first();
console.table(res);
console.log(`Aceite: calendário 2026 (id_sae 6) = ${n6.n} dias, ${n6.l} letivos (esperado 318/215)`);
const m706 = await db('matriz_curricular').where({ ano: t706.ano }).whereRaw('lower(serie) = lower(?)', [t706.serie]).count('* as n').first();
console.log(`Aceite: turma 706 = ${t706.serie} ${t706.nome} ${t706.turno} ${t706.ano}; ${g706.n} tempos na grade (esperado 30); componentes: ${m706.n} pela matriz da série + ${c706.n} exceções da turma (esperado 14)`);
if (foraPeriodo.length) console.log('Dias fora do período do calendário:', foraPeriodo.join(', '));
if (soCsm.length) {
  console.log(`Matriz: ${soCsm.length} linha(s) cadastradas só no CSM nos anos ${[...anosSae].sort().join(', ')} (o SAE não tem):`);
  const g = {}; for (const b of soCsm) (g[`${b.ano} · ${b.serie}`] ||= []).push(`${nomesD.get(b.disciplina_id)} (${b.carga_horaria ?? '—'} h)`);
  for (const [k, v] of Object.entries(g)) console.log(`  ${k}: ${v.join(', ')}`);
}
const fora = matB.filter((b) => !anosSae.has(b.ano)).length;
if (fora) console.log(`Matriz: ${fora} linha(s) de anos que o SAE não traz (ex.: 2027) — normais, não entram na conferência.`);
if (semTempo.length) console.log(`Grade com aula sem tempo no horário da turma (${new Set(semTempo.map((x) => x.split(' aula')[0])).size} turmas): Integral não tem tempos no SAE; Matutino usa aulas 7–8 e Vespertino a 6, além dos tempos cadastrados.`);
const falhas = res.filter((r) => !r.conferencia.startsWith('  ·') && r.divergencias > 0);
console.log(falhas.length ? `RESULTADO: ${falhas.length} conferência(s) com divergência.` : 'RESULTADO: banco conforme com os dados do SAE.');
await db.destroy();
process.exit(falhas.length ? 1 : 0);
