// Rematrícula aproveita os documentos do aluno já entregues em anos anteriores; origem_ano diz de qual matrícula veio.
export async function up(knex) {
  await knex.schema.alterTable('matricula_documentos', (t) => { t.integer('origem_ano'); });
}
export async function down(knex) {
  await knex.schema.alterTable('matricula_documentos', (t) => { t.dropColumn('origem_ano'); });
}
