// Documento do calendário (SEDUC) lido pela IA: rascunho até alguém conferir; depois fica guardado como origem do calendário.
export async function up(knex) {
  await knex.schema.createTable('calendario_leituras', (t) => {
    t.increments('id');
    t.integer('ano').notNullable();
    t.integer('calendario_id').references('id').inTable('calendarios').onDelete('SET NULL'); // preenchido na confirmação
    t.string('arquivo', 200).notNullable();
    t.string('mime', 60).notNullable();
    t.binary('conteudo').notNullable();
    t.string('status', 12).notNullable(); // lendo | rascunho | falhou | confirmada | descartada
    t.jsonb('dados');
    t.text('erro');
    t.string('modelo', 60);
    t.integer('tokens_entrada');
    t.integer('tokens_saida');
    t.integer('usuario_id').references('id').inTable('usuarios').onDelete('SET NULL');
    t.integer('confirmado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.raw("CREATE UNIQUE INDEX calendario_leituras_uma_uq ON calendario_leituras (ano) WHERE status IN ('lendo', 'rascunho')");
}
export async function down(knex) {
  await knex.schema.dropTable('calendario_leituras');
}
