// Ajustes da revisão: 2ª via no mesmo título, dados com que a matrícula foi enviada e pedido de parcelas em andamento.
export async function up(knex) {
  await knex.schema.alterTable('cobrancas', (t) => { t.date('segunda_via'); }); // vencimento do boleto novo, quando a Kedu reemite
  await knex.schema.alterTable('kedu_matriculas', (t) => {
    t.integer('responsavel_id'); // com quem, em que série e turno foi enviada: se mudar antes das cobranças, envia de novo
    t.string('serie', 60);
    t.string('turno', 30);
    t.timestamp('parcelas_pedidas_em'); // evita pedir as parcelas duas vezes quando a resposta se perde
  });
}
export async function down(knex) {
  await knex.schema.alterTable('kedu_matriculas', (t) => { t.dropColumns('responsavel_id', 'serie', 'turno', 'parcelas_pedidas_em'); });
  await knex.schema.alterTable('cobrancas', (t) => { t.dropColumn('segunda_via'); });
}
