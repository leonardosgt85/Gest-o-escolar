// Pagamentos: histórico dos avisos da Kedu, recuperação dos perdidos e conferência de madrugada.
export async function up(knex) {
  await knex.schema.createTable('kedu_avisos', (t) => {
    t.increments('id');
    t.string('origem', 12).notNullable(); // aviso | recuperado | conferencia
    t.string('tipo', 60); // evento da Kedu
    t.integer('evento_id').unique(); // código no histórico da Kedu: o mesmo aviso não é recuperado duas vezes
    t.jsonb('refs').notNullable().defaultTo('[]'); // códigos de cobrança citados; o resto do aviso não é guardado
    t.integer('matricula_id').references('id').inTable('matriculas').onDelete('CASCADE');
    t.string('resultado', 12).notNullable(); // pendente | processado | ignorado | falhou
    t.string('detalhe', 300);
    t.integer('tentativas').notNullable().defaultTo(0);
    t.timestamp('proxima_em');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['created_at']);
  });
  await knex.raw('CREATE INDEX kedu_avisos_fila_idx ON kedu_avisos (proxima_em) WHERE proxima_em IS NOT NULL');
  await knex.schema.createTable('kedu_conferencias', (t) => {
    t.increments('id');
    t.date('dia').notNullable();
    t.string('ambiente', 12).notNullable();
    t.timestamp('iniciada_em').notNullable().defaultTo(knex.fn.now());
    t.timestamp('terminada_em');
    t.integer('conferidas').notNullable().defaultTo(0); // matrículas
    t.integer('corrigidas').notNullable().defaultTo(0); // parcelas que estavam diferentes
    t.jsonb('falhas').notNullable().defaultTo('[]'); // matrículas que a Kedu recusou consultar
    t.integer('usuario_id').references('id').inTable('usuarios').onDelete('SET NULL'); // vazio: foi a rotina
  });
}
export async function down(knex) {
  await knex.schema.dropTable('kedu_conferencias');
  await knex.schema.dropTable('kedu_avisos');
}
