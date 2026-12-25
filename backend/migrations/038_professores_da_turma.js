// Quem dá aula: o professor passa a ser escolhido por turma e disciplina (antes, via a disciplina em todas as turmas).
// `ate` preenchido = deixou a turma e continua vendo o diário, só para consulta. Substituição = outra pessoa num dia só.
export async function up(knex) {
  await knex.schema.createTable('turma_professores', (t) => {
    t.increments('id');
    t.integer('turma_id').notNullable().references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('disciplina_id').notNullable().references('id').inTable('disciplinas').onDelete('RESTRICT');
    t.integer('usuario_id').notNullable().references('id').inTable('usuarios').onDelete('CASCADE').index();
    t.date('ate');
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamps(true, true);
    t.unique(['turma_id', 'disciplina_id', 'usuario_id']);
  });
  await knex.raw('CREATE UNIQUE INDEX turma_professores_um_ativo ON turma_professores (turma_id, disciplina_id) WHERE ate IS NULL');
  await knex.schema.createTable('diario_substituicoes', (t) => {
    t.increments('id');
    t.integer('turma_id').notNullable().references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('disciplina_id').notNullable().references('id').inTable('disciplinas').onDelete('RESTRICT');
    t.date('data').notNullable();
    t.date('acesso_ate').notNullable();
    t.integer('titular_id').references('id').inTable('usuarios').onDelete('SET NULL');
    t.integer('substituto_id').notNullable().references('id').inTable('usuarios').onDelete('CASCADE').index();
    t.string('motivo', 200);
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamps(true, true);
    t.unique(['turma_id', 'disciplina_id', 'data']);
  });
  // Aproveita o que já existe, do mais certo para o menos: quem lançou chamada, quem está na grade, o único professor da disciplina.
  const entra = (sql) => knex.raw(`INSERT INTO turma_professores (turma_id, disciplina_id, usuario_id) ${sql} ON CONFLICT DO NOTHING`);
  await entra(`SELECT DISTINCT ON (a.turma_id, a.disciplina_id) a.turma_id, a.disciplina_id, a.registrado_por FROM diario_aulas a
    JOIN usuarios u ON u.id = a.registrado_por AND u.professor AND u.situacao = 'Ativo' ORDER BY a.turma_id, a.disciplina_id, a.data DESC`);
  await entra(`SELECT DISTINCT ON (g.turma_id, g.disciplina_id) g.turma_id, g.disciplina_id, g.professor_id FROM grade_horaria g
    JOIN usuarios u ON u.id = g.professor_id AND u.professor AND u.situacao = 'Ativo' ORDER BY g.turma_id, g.disciplina_id, g.vigente_desde DESC`);
  await entra(`SELECT x.turma_id, x.disciplina_id, min(ud.usuario_id) FROM (
      SELECT t.id AS turma_id, m.disciplina_id FROM turmas t JOIN matriz_curricular m ON m.ano = t.ano AND lower(m.serie) = lower(t.serie)
      UNION SELECT turma_id, disciplina_id FROM turma_componentes) x
    JOIN usuario_disciplinas ud ON ud.disciplina_id = x.disciplina_id JOIN usuarios u ON u.id = ud.usuario_id AND u.professor AND u.situacao = 'Ativo'
    GROUP BY 1, 2 HAVING count(*) = 1`);
  await knex.raw('INSERT INTO usuario_disciplinas (usuario_id, disciplina_id) SELECT DISTINCT usuario_id, disciplina_id FROM turma_professores ON CONFLICT DO NOTHING');
}
export async function down(knex) {
  await knex.schema.dropTable('diario_substituicoes');
  await knex.schema.dropTable('turma_professores');
}
