// Ficha de informações médicas da matrícula: respostas guardadas em um único campo JSON (marcações e textos).
export async function up(knex) {
  await knex.schema.alterTable('matriculas', (t) => {
    t.jsonb('ficha_medica');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('matriculas', (t) => t.dropColumn('ficha_medica'));
}
