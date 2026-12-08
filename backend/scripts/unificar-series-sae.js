// Une as séries que o seed 020 gravou com nome diferente do usado no CSM:
//   1ª/2ª/3ª série EM -> 1ª/2ª/3ª série   ·   Pré I/Pré II -> Nível I/Nível II
// São os nomes da escola (regra em src/services/series.js); o seed 020 também passa a usá-los (SERIE_MAP).
// Turma do SAE com "gêmea" no CSM (mesmo ano, nome e turno): a do CSM fica (com alunos, valor da parcela etc.)
//   e recebe o código do SAE, calendário, horário, datas, grade, fases, ajustes e C.H. da turma.
// Matriz com linha nos dois nomes: fica a linha do CSM com os VALORES DO SAE; a do SAE é apagada.
// O resto só troca o nome da série. Tudo numa transação.
// Uso (pasta backend):  node scripts/unificar-series-sae.js --simular   e depois   node scripts/unificar-series-sae.js
import { db } from '../src/db.js';

const SIMULAR = process.argv.includes('--simular');
const PARES = [['1ª série EM', '1ª série'], ['2ª série EM', '2ª série'], ['3ª série EM', '3ª série'], ['Pré I', 'Nível I'], ['Pré II', 'Nível II']];
const FILHAS = ['grade_horaria', 'turma_componentes', 'calendario_fases', 'aula_ajustes', 'matriculas', 'diario_aulas', 'diario_notas'];
const lower = (q, col, v) => q.whereRaw(`lower(${col}) = lower(?)`, [v]);
const log = [];
class Simulacao extends Error {}

try {
  await db.transaction(async (trx) => {
    for (const [de, para] of PARES) {
      const doSae = await lower(trx('turmas'), 'serie', de);
      const matSae = await lower(trx('matriz_curricular'), 'serie', de);
      if (!doSae.length && !matSae.length) continue;
      // grafia exata do CSM
      const nomeCsm = ((await lower(trx('turmas'), 'serie', para).first()) || (await lower(trx('matriz_curricular'), 'serie', para).first()) || { serie: para }).serie;
      let unidas = 0, renomeadas = 0, mUnidas = 0, mRenomeadas = 0;

      for (const t of doSae) {
        const gemea = await lower(lower(trx('turmas'), 'serie', nomeCsm).where({ ano: t.ano, turno: t.turno }), 'nome', t.nome).whereNot({ id: t.id }).first();
        if (!gemea) { await trx('turmas').where({ id: t.id }).update({ serie: nomeCsm }); renomeadas++; continue; }
        // passa os filhos da turma do SAE para a gêmea do CSM (o que já existir na gêmea prevalece)
        for (const tab of FILHAS) {
          if (!(await trx.schema.hasTable(tab))) continue;
          if (tab === 'grade_horaria') await trx.raw('delete from grade_horaria g where g.turma_id = ? and exists (select 1 from grade_horaria x where x.turma_id = ? and x.dia_semana = g.dia_semana and x.aula = g.aula and x.vigente_desde = g.vigente_desde)', [t.id, gemea.id]);
          if (tab === 'turma_componentes') await trx.raw('delete from turma_componentes c where c.turma_id = ? and exists (select 1 from turma_componentes x where x.turma_id = ? and x.disciplina_id = c.disciplina_id)', [t.id, gemea.id]);
          if (tab === 'calendario_fases') await trx.raw('delete from calendario_fases f where f.turma_id = ? and exists (select 1 from calendario_fases x where x.turma_id = ? and x.calendario_id = f.calendario_id and x.numero = f.numero)', [t.id, gemea.id]);
          await trx(tab).where({ turma_id: t.id }).update({ turma_id: gemea.id });
        }
        const campos = {};
        for (const k of ['calendario_id', 'horario_aula_id', 'data_inicio', 'data_fim']) if (gemea[k] == null && t[k] != null) campos[k] = t[k];
        if (gemea.minutos_hora_aula === 45 && t.minutos_hora_aula !== 45) campos.minutos_hora_aula = t.minutos_hora_aula;
        const idSae = gemea.id_sae ?? t.id_sae;
        await trx('turmas').where({ id: t.id }).del();
        await trx('turmas').where({ id: gemea.id }).update({ ...campos, id_sae: idSae });
        unidas++;
      }

      for (const m of matSae) {
        const gemea = await lower(trx('matriz_curricular'), 'serie', nomeCsm).where({ ano: m.ano, disciplina_id: m.disciplina_id }).whereNot({ id: m.id }).first();
        if (!gemea) { await trx('matriz_curricular').where({ id: m.id }).update({ serie: nomeCsm }); mRenomeadas++; continue; }
        await trx('matriz_curricular').where({ id: m.id }).del();
        await trx('matriz_curricular').where({ id: gemea.id }).update({ carga_horaria: m.carga_horaria, aulas_semana: m.aulas_semana, dias_semana: JSON.stringify(m.dias_semana || []), ch_fases: m.ch_fases ? JSON.stringify(m.ch_fases) : null, unidade_ch: m.unidade_ch });
        mUnidas++;
      }
      log.push({ de, para: nomeCsm, turmas_unidas: unidas, turmas_renomeadas: renomeadas, matriz_unidas: mUnidas, matriz_renomeadas: mRenomeadas });
    }
    if (SIMULAR) throw new Simulacao();
  });
} catch (e) { if (!(e instanceof Simulacao)) { await db.destroy(); throw e; } }

if (log.length) console.table(log); else console.log('Nada a unir: as séries do SAE já estão com os nomes do CSM.');
console.log(SIMULAR ? 'SIMULAÇÃO: nada foi gravado. Rode sem --simular para gravar.' : 'Gravado.');
await db.destroy();
