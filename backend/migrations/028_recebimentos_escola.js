// Pagamento recebido na escola: fica salvo na hora; a baixa na Kedu vai depois, quando ela aceitar (o boleto pode demorar a ser registrado).
export async function up(knex) {
  await knex.schema.createTable('recebimentos_escola', (t) => {
    t.increments('id');
    t.integer('cobranca_id').notNullable().references('id').inTable('cobrancas').onDelete('CASCADE');
    t.decimal('valor', 12, 2).notNullable(); // congelado no registro
    t.date('data').notNullable(); // dia em que a família pagou
    t.string('forma', 20).notNullable();
    t.string('comprovante', 100);
    t.string('observacao', 200);
    t.string('situacao', 12).notNullable().defaultTo('aguardando'); // aguardando | concluida | verificar | cancelada
    t.string('status_kedu', 30); // último status visto na tentativa
    t.integer('falhas').notNullable().defaultTo(0);
    t.timestamp('proxima_em').notNullable().defaultTo(knex.fn.now());
    t.string('erro', 300);
    t.timestamp('concluida_em');
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.integer('cancelado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.string('motivo_cancelamento', 200);
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw("CREATE UNIQUE INDEX recebimentos_escola_vivo_uq ON recebimentos_escola (cobranca_id) WHERE situacao <> 'cancelada'"); // clique duplo não registra duas vezes
  await knex.raw("CREATE INDEX recebimentos_escola_fila_idx ON recebimentos_escola (proxima_em) WHERE situacao = 'aguardando'");
  // permissão própria: começa com quem já podia registrar (altera alunos) e com quem lança pagamento de material
  await knex.raw(`INSERT INTO grupo_permissoes (grupo_id, chave, valor)
    SELECT DISTINCT grupo_id, 'academico.recebimentos', '1' FROM grupo_permissoes WHERE (chave = 'academico.alunos' AND valor = '2') OR (chave = 'academico.itens.pagamento' AND valor = '1')
    ON CONFLICT DO NOTHING`);
}
export async function down(knex) {
  await knex('grupo_permissoes').where({ chave: 'academico.recebimentos' }).del();
  await knex.schema.dropTable('recebimentos_escola');
}
