// Cobranças das matrículas (Kedu): vínculos dos cadastros, plano de pagamento, parcelas e avisos recebidos.
export async function up(knex) {
  await knex.schema.createTable('kedu_vinculos', (t) => {
    t.increments('id');
    t.string('ambiente', 12).notNullable(); // sandbox | producao (código de um nunca é usado no outro)
    t.string('tipo', 10).notNullable(); // pessoa | aluno
    t.integer('local_id').notNullable();
    t.uuid('ref_id').notNullable();
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.unique(['ambiente', 'tipo', 'local_id']);
  });
  await knex.schema.createTable('cobranca_planos', (t) => {
    t.increments('id');
    t.integer('matricula_id').notNullable().references('id').inTable('matriculas').onDelete('CASCADE');
    t.string('ambiente', 12).notNullable();
    t.string('identificador', 60).notNullable().unique(); // vai na descrição do plano: evita criar em dobro quando a resposta se perde
    t.uuid('ref_id');
    t.string('status', 12).notNullable().defaultTo('criando'); // criando | ativo | cancelado
    t.timestamp('sincronizado_em');
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('created_at').defaultTo(knex.fn.now());
  });
  await knex.raw("CREATE UNIQUE INDEX cobranca_planos_vivo_uq ON cobranca_planos (matricula_id) WHERE status <> 'cancelado'");
  await knex.schema.createTable('cobrancas', (t) => {
    t.increments('id');
    t.integer('plano_id').notNullable().references('id').inTable('cobranca_planos').onDelete('CASCADE');
    t.integer('numero').notNullable();
    t.date('vencimento').notNullable();
    t.decimal('valor', 12, 2).notNullable();
    t.string('status', 30).notNullable();
    t.integer('origem_id').notNullable(); // código da 1ª via na Kedu; as 2ªs vias apontam para ele
    t.uuid('ref_id').notNullable(); // via atual
    t.string('linha_digitavel', 80);
    t.text('pix');
    t.decimal('valor_pago', 12, 2);
    t.date('pago_em');
    t.string('forma', 40);
    t.timestamp('updated_at').defaultTo(knex.fn.now());
    t.unique(['plano_id', 'numero']);
  });
  await knex.raw('CREATE INDEX cobrancas_ref_idx ON cobrancas (ref_id)');
}
export async function down(knex) {
  for (const t of ['cobrancas', 'cobranca_planos', 'kedu_vinculos']) await knex.schema.dropTable(t);
}
