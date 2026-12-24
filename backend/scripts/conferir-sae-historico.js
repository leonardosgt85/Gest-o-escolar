// Conferência do histórico escolar: SAE (import/sae_historico.json) × banco, registro a registro.
// Uso: node scripts/conferir-sae-historico.js
import { db } from '../src/db.js';
import { lerHistorico, CAMPOS_CURSO, CAMPOS_NOTA } from './sae/historicoSae.js';

const norm = (v) => (v === null || v === undefined || v === '' ? null : typeof v === 'number' ? v : /^-?\d+(\.\d+)?$/.test(String(v)) ? Number(v) : String(v).trim());
const dados = lerHistorico();
const alunos = new Map((await db('alunos').whereNotNull('legacy_id').select('id', 'legacy_id', 'nome_completo')).map((a) => [String(a.legacy_id).trim(), a]));
const cursosBd = new Map((await db('historico_escolar').where({ origem: 'sae' })).map((c) => [c.id_sae, c]));
const notasBd = new Map((await db('historico_notas').whereNotNull('id_sae')).map((n) => [n.id_sae, n]));
const div = [];
const semAluno = [];
const idsSae = new Set();
for (const a of dados) {
  const al = alunos.get(a.codigo);
  if (!al) { semAluno.push(a.codigo); continue; }
  for (const c of a.cursos) {
    idsSae.add(c.id_sae);
    const b = cursosBd.get(c.id_sae);
    const onde = `aluno ${a.codigo} (${al.nome_completo}) · ${c.ano} ${c.serie}`;
    if (!b) { div.push(`${onde}: curso não está no banco`); continue; }
    if (b.aluno_id !== al.id) div.push(`${onde}: curso ligado a outro aluno`);
    for (const k of CAMPOS_CURSO) if (norm(b[k]) !== norm(c[k])) div.push(`${onde}: ${k} banco=${b[k]} sae=${c[k]}`);
    const vistas = new Set();
    for (const n of c.notas) {
      if (vistas.has(n.disciplina_nome.toLowerCase())) continue;
      vistas.add(n.disciplina_nome.toLowerCase());
      const nb = notasBd.get(n.id_sae);
      if (!nb) { div.push(`${onde} · ${n.disciplina_nome}: nota não está no banco`); continue; }
      if (nb.historico_id !== b.id) div.push(`${onde} · ${n.disciplina_nome}: nota ligada a outro curso`);
      for (const k of CAMPOS_NOTA) if (norm(nb[k]) !== norm(n[k])) div.push(`${onde} · ${n.disciplina_nome}: ${k} banco=${nb[k]} sae=${n[k]}`);
    }
  }
}
const sobrando = [...cursosBd.keys()].filter((id) => !idsSae.has(id));
const semLegacy = await db('alunos').whereNull('legacy_id').whereNull('excluido_em').count('* as n').first();
console.log(`SAE: ${dados.length} alunos · ${dados.reduce((t, a) => t + a.cursos.length, 0)} cursos · ${dados.reduce((t, a) => t + a.cursos.reduce((s, c) => s + c.notas.length, 0), 0)} notas`);
console.log(`Banco: ${cursosBd.size} cursos e ${notasBd.size} notas de origem SAE`);
if (semAluno.length) console.log(`Alunos do SAE sem cadastro no CSM: ${semAluno.length} (${semAluno.slice(0, 30).join(', ')}${semAluno.length > 30 ? '…' : ''})`);
if (Number(semLegacy.n)) console.log(`Alunos do CSM sem código do SAE (legacy_id): ${semLegacy.n}`);
if (sobrando.length) console.log(`Cursos no banco que não estão no arquivo do SAE: ${sobrando.length}`);
if (div.length) { console.log(`\n${div.length} divergência(s):`); div.slice(0, 200).forEach((d) => console.log(' - ' + d)); if (div.length > 200) console.log(` … e mais ${div.length - 200}`); }
console.log(div.length || sobrando.length ? '\nbanco DIVERGENTE' : '\nbanco conforme');
await db.destroy();
