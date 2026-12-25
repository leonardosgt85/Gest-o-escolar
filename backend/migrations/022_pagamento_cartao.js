// Link de pagamento no cartão (Kedu), guardado na parcela: reaproveita o que está aberto e cancela quando a parcela é paga de outro jeito.
export async function up(knex) {
  await knex.schema.alterTable('cobrancas', (t) => {
    t.uuid('cartao_ref');
    t.integer('cartao_cobranca'); // código da via que o link paga
    t.text('cartao_url');
    t.timestamp('cartao_expira');
  });
}
export async function down(knex) {
  await knex.schema.alterTable('cobrancas', (t) => t.dropColumns('cartao_ref', 'cartao_cobranca', 'cartao_url', 'cartao_expira'));
}
