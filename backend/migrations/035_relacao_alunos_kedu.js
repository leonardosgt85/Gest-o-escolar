// Relação de alunos: última comparação entre as matrículas da escola e as da Kedu, por ano.
export async function up(knex) {
  await knex.schema.createTable('kedu_comparacoes', (t) => {
    t.increments('id');
    t.integer('ano').notNullable();
    t.string('ambiente', 12).notNullable();
    t.jsonb('resultado').notNullable();
    t.integer('divergencias').notNullable().defaultTo(0);
    t.timestamp('feita_em').notNullable().defaultTo(knex.fn.now());
    t.unique(['ano', 'ambiente']);
  });
}
export async function down(knex) {
  await knex.schema.dropTable('kedu_comparacoes');
}
