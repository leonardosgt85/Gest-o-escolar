// Matrícula e contrato na Kedu: é deles que nascem as parcelas com garantia.
export async function up(knex) {
  await knex.schema.createTable('kedu_matriculas', (t) => {
    t.increments('id');
    t.integer('matricula_id').references('id').inTable('matriculas').onDelete('SET NULL'); // sem matrícula: resta cancelar na Kedu
    t.string('ambiente', 12).notNullable();
    t.string('registro', 40).notNullable(); // nº de matrícula do aluno, igual nos dois sistemas
    t.integer('ano').notNullable();
    t.string('situacao', 12).notNullable().defaultTo('pendente'); // pendente | enviada | concluida | verificar | cancelando | cancelada
    t.integer('kedu_id'); // código da matrícula na Kedu
    t.integer('contrato_id'); // código do contrato na Kedu
    t.integer('responsavel_kedu');
    t.integer('dependente_kedu');
    t.jsonb('termos'); // valores e vencimentos que estão no contrato de lá
    t.integer('turma_id'); // nossa turma já informada à Kedu
    t.string('documento', 24); // PENDING_VALIDATION | VALIDATED | DENIED
    t.string('documento_motivo', 300);
    t.timestamp('documento_em'); // última consulta da validação
    t.string('erro', 300);
    t.integer('falhas').notNullable().defaultTo(0);
    t.timestamp('proxima_em');
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.raw("CREATE UNIQUE INDEX kedu_matriculas_viva_uq ON kedu_matriculas (matricula_id) WHERE situacao <> 'cancelada'");
  await knex.raw("CREATE INDEX kedu_matriculas_fila_idx ON kedu_matriculas (proxima_em) WHERE situacao <> 'cancelada'");
  await knex.schema.alterTable('cobranca_planos', (t) => { t.boolean('garantido').notNullable().defaultTo(false); }); // gerado a partir do contrato
  await knex.schema.alterTable('cobrancas', (t) => { t.boolean('garantida').notNullable().defaultTo(false); }); // o que a Kedu responde
}
export async function down(knex) {
  await knex.schema.alterTable('cobrancas', (t) => { t.dropColumn('garantida'); });
  await knex.schema.alterTable('cobranca_planos', (t) => { t.dropColumn('garantido'); });
  await knex.schema.dropTable('kedu_matriculas');
}
