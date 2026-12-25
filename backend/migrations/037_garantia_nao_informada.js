// A Kedu pode não informar se a parcela é garantida (campo novo, ausente em parte dos ambientes): vazio não é o mesmo que "não".
export async function up(knex) {
  await knex.raw('ALTER TABLE cobrancas ALTER COLUMN garantida DROP NOT NULL, ALTER COLUMN garantida DROP DEFAULT');
}
export async function down(knex) {
  await knex.raw('UPDATE cobrancas SET garantida = false WHERE garantida IS NULL');
  await knex.raw('ALTER TABLE cobrancas ALTER COLUMN garantida SET DEFAULT false, ALTER COLUMN garantida SET NOT NULL');
}
