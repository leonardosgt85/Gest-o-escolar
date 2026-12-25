// Matrícula suspensa na conferência final: { motivo, por, usuario_id, em, email, avisado_em, erro }. Vazio = não suspensa.
export async function up(knex) {
  await knex.schema.alterTable('matriculas', (t) => { t.jsonb('suspensao'); });
}
export async function down(knex) {
  await knex.schema.alterTable('matriculas', (t) => { t.dropColumn('suspensao'); });
}
