// Cupom de desconto: a família digita no pré-cadastro, ou a escola já deixa no link. O desconto entra na matrícula antes do contrato.
export async function up(knex) {
  await knex.schema.createTable('cupons', (t) => {
    t.increments('id');
    t.string('codigo', 20).notNullable().unique();
    t.integer('ano').notNullable();
    t.decimal('percentual', 5, 2).notNullable();
    t.string('motivo', 100).notNullable();
    t.date('valido_ate'); // vazio = enquanto a matrícula do ano estiver aberta
    t.integer('limite_usos'); // vazio = sem limite
    t.boolean('ativo').notNullable().defaultTo(true);
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.schema.alterTable('pre_cadastros', (t) => { t.integer('cupom_id').references('id').inTable('cupons').onDelete('SET NULL'); });
  await knex.schema.alterTable('matriculas', (t) => { t.integer('cupom_id').references('id').inTable('cupons').onDelete('SET NULL'); });
}
export async function down(knex) {
  await knex.schema.alterTable('matriculas', (t) => { t.dropColumn('cupom_id'); });
  await knex.schema.alterTable('pre_cadastros', (t) => { t.dropColumn('cupom_id'); });
  await knex.schema.dropTable('cupons');
}
