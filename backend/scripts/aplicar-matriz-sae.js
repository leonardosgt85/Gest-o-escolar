// Iguala a matriz curricular do CSM à do SAE nas linhas que já existiam antes do seed 020 e ficaram diferentes
// (o seed não sobrescreve). Atualiza só carga horária, aulas/semana e dias da semana; não cria nem apaga linhas.
// Uso (pasta backend):
//   node scripts/aplicar-matriz-sae.js --simular   (mostra o que muda, não grava)
//   node scripts/aplicar-matriz-sae.js             (grava, numa transação)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from '../src/db.js';

const SIMULAR = process.argv.includes('--simular');
const J = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../import/sae_calendario_matriz.seed.json'), 'utf8'));
// Mesma correspondência do seed 020 (SERIE_MAP)
const SERIE_MAP = { 'Berçário': 'Berçário', 'Mini Maternal': 'Maternal I', 'Maternal': 'Maternal II', 'Nível I': 'Nível I', 'Nível II': 'Nível II', '1º ano Ens.Fund.': '1º ano', '2º ano Ens.Fund.': '2º ano', '3º ano Ens.Fund.': '3º ano', '4º ano Ens.Fund.': '4º ano', '5º ano Ens.Fund.': '5º ano', '6º ano Ens.Fund.': '6º ano', '7º ano Ens.Fund.': '7º ano', '8º ano Ens.Fund.': '8º ano', '9º ano Ens.Fund.': '9º ano', '1º ano Ens. Médio': '1ª série', '2º ano Ens. Médio': '2ª série', '3º ano Ens. Médio': '3ª série' };

const disc = new Map((await db('disciplinas').whereNotNull('id_sae').select('id', 'id_sae', 'nome')).map((d) => [d.id_sae, d]));
const linhas = await db('matriz_curricular');
const mudar = [];
for (const m of J.matriz_curricular) {
  const d = disc.get(m.disciplina_id_sae);
  const serie = SERIE_MAP[m.serie_sae];
  if (!d || !serie) continue;
  const b = linhas.find((x) => x.ano === m.ano && x.disciplina_id === d.id && x.serie.toLowerCase() === serie.toLowerCase());
  if (!b) continue;
  const novo = { carga_horaria: m.carga_horaria, aulas_semana: m.aulas_semana, dias_semana: m.dias_semana || [] };
  const igual = b.carga_horaria === novo.carga_horaria && (b.aulas_semana ?? null) === novo.aulas_semana && JSON.stringify(b.dias_semana) === JSON.stringify(novo.dias_semana);
  if (!igual) mudar.push({ id: b.id, ano: m.ano, serie: b.serie, disciplina: d.nome, antes: `${b.carga_horaria ?? '—'} h · ${b.aulas_semana ?? '—'}/sem · [${(b.dias_semana || []).join(',')}]`, depois: `${novo.carga_horaria ?? '—'} h · ${novo.aulas_semana ?? '—'}/sem · [${novo.dias_semana.join(',')}]`, novo });
}
console.table(mudar.map(({ novo, id, ...r }) => r));
if (!mudar.length) console.log('Nada a mudar: a matriz já está igual à do SAE.');
else if (SIMULAR) console.log(`SIMULAÇÃO: ${mudar.length} linha(s) seriam atualizadas. Rode sem --simular para gravar.`);
else {
  await db.transaction(async (trx) => {
    for (const x of mudar) await trx('matriz_curricular').where({ id: x.id }).update({ carga_horaria: x.novo.carga_horaria, aulas_semana: x.novo.aulas_semana, dias_semana: JSON.stringify(x.novo.dias_semana) });
  });
  console.log(`${mudar.length} linha(s) da matriz atualizadas com os valores do SAE.`);
}
await db.destroy();
