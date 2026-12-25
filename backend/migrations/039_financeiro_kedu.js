// Módulo Financeiro: cópia dos relatórios da Kedu (cobranças e repasse), para consultar sem depender dela no ar.
export async function up(knex) {
  await knex.schema.createTable('kedu_titulos', (t) => {
    t.increments('id');
    t.string('ambiente', 20).notNullable();
    t.integer('kedu_id').notNullable();
    t.uuid('ref_id').notNullable().index();
    t.string('status', 40).notNullable();
    t.decimal('valor', 12, 2).notNullable();
    t.decimal('pago', 12, 2);
    t.decimal('atualizado', 12, 2); // com juros, multa e desconto, no dia da importação
    t.date('vencimento').notNullable();
    t.date('pago_em');
    t.string('forma', 40);
    t.string('descricao', 200);
    t.integer('responsavel_kedu');
    t.string('responsavel', 200);
    t.string('aluno', 200);
    t.string('serie', 80);
    t.string('turma', 80);
    t.unique(['ambiente', 'kedu_id']);
    t.index(['ambiente', 'vencimento']);
  });
  await knex.schema.createTable('kedu_repasses', (t) => {
    t.string('ambiente', 20).notNullable();
    t.integer('ano').notNullable();
    t.jsonb('linhas').notNullable().defaultTo('[]');
    t.string('erro', 500);
    t.timestamp('em').notNullable().defaultTo(knex.fn.now());
    t.primary(['ambiente', 'ano']);
  });
  await knex.schema.createTable('kedu_importacoes', (t) => {
    t.increments('id');
    t.string('ambiente', 20).notNullable();
    t.integer('usuario_id').references('id').inTable('usuarios').onDelete('SET NULL'); // vazio = rotina da madrugada
    t.jsonb('anos').notNullable().defaultTo('[]');
    t.integer('titulos');
    t.string('erro', 500);
    t.timestamp('iniciada_em').notNullable().defaultTo(knex.fn.now());
    t.timestamp('terminada_em');
  });
  await knex('habilitacoes').where({ chave: 'financeiro' }).update({ descricao: 'Recebimentos, inadimplência e repasse da Kedu', ativo: true }); // banco novo: vem da carga inicial
  // valores da escola inteira: só direção (quem administra os usuários) e perfis do financeiro. Os demais, a escola libera em Perfis de acesso.
  await knex.raw(`INSERT INTO grupo_permissoes (grupo_id, chave, valor)
    SELECT g.id, 'financeiro.relatorios', 1 FROM grupos_permissao g
    WHERE g.nome ILIKE 'financ%' OR EXISTS (SELECT 1 FROM grupo_permissoes p WHERE p.grupo_id = g.id AND p.chave = 'gerencial.usuarios' AND p.valor::text = '2')
    ON CONFLICT DO NOTHING`);
}
export async function down(knex) {
  await knex('grupo_permissoes').where({ chave: 'financeiro.relatorios' }).del();
  await knex('habilitacoes').where({ chave: 'financeiro' }).update({ ativo: false, descricao: 'Em breve' });
  for (const t of ['kedu_importacoes', 'kedu_repasses', 'kedu_titulos']) await knex.schema.dropTable(t);
}
