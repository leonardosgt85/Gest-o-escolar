// Documento do aluno: entregue só com arquivo; sem ele, dispensa com motivo, autor e data.
export async function up(knex) {
  await knex.schema.alterTable('matriculas', (t) => { t.jsonb('docs_dispensas').notNullable().defaultTo('{}'); });
}
export async function down(knex) {
  await knex.schema.alterTable('matriculas', (t) => { t.dropColumn('docs_dispensas'); });
}
