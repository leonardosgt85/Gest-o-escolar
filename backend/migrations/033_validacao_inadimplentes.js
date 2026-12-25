// Validação dos inadimplentes: o que a Kedu respondeu sobre cada parcela vencida, quando e a pedido de quem.
export async function up(knex) {
  await knex.schema.createTable('inadimplencia_validacoes', (t) => {
    t.increments('id');
    t.integer('cobranca_id').notNullable().references('id').inTable('cobrancas').onDelete('CASCADE');
    t.string('resultado', 12).notNullable(); // confirmada | paga | divergente
    t.string('status_kedu', 30).notNullable();
    t.string('motivo', 200);
    t.decimal('valor_atualizado', 12, 2); // com juros e multa no dia da validação
    t.integer('usuario_id').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['cobranca_id', 'id']);
  });
}
export async function down(knex) {
  await knex.schema.dropTable('inadimplencia_validacoes');
}
