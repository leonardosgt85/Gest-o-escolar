// Comprovante do boleto: vale como baixa provisória até a Kedu confirmar. Passado o prazo do banco, a escola verifica presencialmente.
export async function up(knex) {
  await knex.schema.createTable('comprovantes_pagamento', (t) => {
    t.increments('id');
    t.integer('cobranca_id').notNullable().references('id').inTable('cobrancas').onDelete('CASCADE');
    t.date('data').notNullable(); // dia do pagamento, informado por quem enviou
    t.date('prazo').notNullable(); // último dia para a Kedu confirmar (2 dias úteis)
    t.string('origem', 12).notNullable(); // familia | secretaria
    t.string('situacao', 12).notNullable().defaultTo('aguardando'); // aguardando | verificar | validado | recusado
    t.string('motivo', 300);
    t.string('arquivo', 120).notNullable();
    t.string('mime', 60).notNullable();
    t.binary('conteudo').notNullable();
    t.string('sha256', 64).notNullable();
    t.timestamp('validado_em');
    t.timestamp('ultima_em'); // última consulta à Kedu
    t.timestamp('proxima_em').notNullable().defaultTo(knex.fn.now());
    t.timestamp('conferido_em'); // verificação presencial
    t.integer('conferido_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.string('observacao', 200);
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw("CREATE UNIQUE INDEX comprovantes_pagamento_vivo_uq ON comprovantes_pagamento (cobranca_id) WHERE situacao <> 'recusado'");
  await knex.raw("CREATE INDEX comprovantes_pagamento_fila_idx ON comprovantes_pagamento (proxima_em) WHERE situacao = 'aguardando'");
}
export async function down(knex) {
  await knex.schema.dropTable('comprovantes_pagamento');
}
