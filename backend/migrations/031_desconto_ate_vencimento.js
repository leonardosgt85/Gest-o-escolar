// O desconto do contrato só vale até o vencimento: a parcela guarda o valor integral e, à parte, o desconto.
// Parcelas já geradas ficam com desconto zero: o valor delas já saiu com o abatimento.
export async function up(knex) {
  await knex.schema.alterTable('cobrancas', (t) => { t.decimal('desconto', 12, 2).notNullable().defaultTo(0); });
}
export async function down(knex) {
  await knex.schema.alterTable('cobrancas', (t) => { t.dropColumn('desconto'); });
}
