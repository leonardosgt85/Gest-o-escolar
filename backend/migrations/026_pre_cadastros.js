// Pré-cadastro pelo link: a família preenche, a escola confere. Nada entra em alunos/pessoas/matrículas antes de alguém validar.
export async function up(knex) {
  await knex.schema.createTable('pre_cadastros', (t) => {
    t.increments('id');
    t.integer('ano').notNullable();
    t.string('contato_nome', 150).notNullable();
    t.string('contato_email', 150);
    t.string('status', 12).notNullable().defaultTo('aberto'); // aberto (com a família) | enviado (com a escola) | validado | descartado
    t.string('token_hash', 64).unique();
    t.text('token_enc');
    t.timestamp('expira_em');
    t.jsonb('dados'); // apagado ao validar ou descartar
    t.jsonb('ficha_medica');
    t.text('devolucao'); // o que a escola pediu para corrigir
    t.timestamp('email_em');
    t.timestamp('acesso_em');
    t.timestamp('enviado_em');
    t.integer('aluno_id').references('id').inTable('alunos').onDelete('SET NULL');
    t.integer('matricula_id').references('id').inTable('matriculas').onDelete('SET NULL');
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.integer('analisado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('analisado_em');
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('pre_cadastro_documentos', (t) => {
    t.increments('id');
    t.integer('pre_cadastro_id').notNullable().references('id').inTable('pre_cadastros').onDelete('CASCADE');
    t.string('chave', 30).notNullable();
    t.string('arquivo', 200).notNullable();
    t.string('mime', 100).notNullable();
    t.binary('conteudo').notNullable();
    t.string('sha256', 64).notNullable();
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.unique(['pre_cadastro_id', 'chave']);
  });
}
export async function down(knex) {
  await knex.schema.dropTable('pre_cadastro_documentos');
  await knex.schema.dropTable('pre_cadastros');
}
