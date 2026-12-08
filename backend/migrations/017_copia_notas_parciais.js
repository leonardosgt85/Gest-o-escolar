// Copia as notas já lançadas no diário (diario_notas: P.M., P.B., Sim.) para as notas parciais por avaliação,
// usando o esquema de cada turma × disciplina (1ª, 2ª e 3ª avaliação do esquema, na ordem).
// diario_notas NÃO é apagada (fica como cópia de segurança). Rodar de novo não duplica.
export async function up(knex) {
  const pares = await knex('diario_notas').distinct('turma_id', 'disciplina_id');
  const padrao = async (ano) => (await knex('esquemas_notas').where({ padrao: true }).where('ano', '<=', ano).orderBy('ano', 'desc').first())
    || knex('esquemas_notas').where({ padrao: true }).orderBy('ano').first();
  for (const { turma_id: tid, disciplina_id: did } of pares) {
    const t = await knex('turmas').where({ id: tid }).first();
    if (!t) continue;
    const comp = await knex('turma_componentes').where({ turma_id: tid, disciplina_id: did }).first();
    const mat = await knex('matriz_curricular').where({ ano: t.ano, disciplina_id: did }).whereRaw('lower(serie) = lower(?)', [t.serie]).first();
    const eid = comp?.esquema_id || mat?.esquema_id || (await padrao(t.ano))?.id;
    if (!eid) continue;
    const avs = await knex('esquema_avaliacoes').where({ esquema_id: eid }).whereIn('tipo', ['nota', 'conceito']).orderBy('seq');
    const campos = ['pm', 'pb', 'sim'];
    const notas = await knex('diario_notas').where({ turma_id: tid, disciplina_id: did });
    const linhas = [];
    for (const n of notas) {
      campos.forEach((c, i) => {
        if (n[c] === null || n[c] === undefined || !avs[i]) return;
        linhas.push({ turma_id: tid, disciplina_id: did, bimestre: n.bimestre, aluno_id: n.aluno_id, avaliacao_id: avs[i].id, valor: n[c], lancado_por: n.lancado_por, updated_at: n.updated_at });
      });
    }
    for (let i = 0; i < linhas.length; i += 500) await knex('diario_notas_parciais').insert(linhas.slice(i, i + 500)).onConflict(['turma_id', 'disciplina_id', 'bimestre', 'aluno_id', 'avaliacao_id']).ignore();
  }
}

// Desfazer não apaga notas: as parciais podem ter sido lançadas depois da cópia.
export async function down() {}
