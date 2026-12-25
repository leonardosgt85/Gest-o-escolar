// Controle das baixas: a baixa só conta como validada quando uma consulta à Kedu mostra a parcela paga por ela.
export async function up(knex) {
  await knex.schema.alterTable('recebimentos_escola', (t) => {
    t.timestamp('validada_em'); // consulta que confirmou a baixa na Kedu
    t.timestamp('ultima_em'); // última tentativa ou consulta
  });
  await knex.raw(`UPDATE recebimentos_escola r SET validada_em = r.concluida_em, ultima_em = r.concluida_em
    FROM cobrancas c WHERE c.id = r.cobranca_id AND r.situacao = 'concluida' AND c.status = 'PAID'`);
}
export async function down(knex) {
  await knex.schema.alterTable('recebimentos_escola', (t) => { t.dropColumns('validada_em', 'ultima_em'); });
}
