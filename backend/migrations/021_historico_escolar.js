// Histórico escolar: anos conferidos, notas, leituras feitas pela IA e nomes de disciplina equivalentes.
export async function up(knex) {
  // segunda conferência do histórico, feita por quem valida a matrícula: { por, usuario_id, em, anos }
  await knex.schema.alterTable('matriculas', (t) => { t.jsonb('historico_reconferencia'); });
  await knex.schema.createTable('historico_leituras', (t) => {
    t.increments('id');
    t.integer('aluno_id').notNullable().references('id').inTable('alunos').onDelete('CASCADE');
    t.integer('documento_id').references('id').inTable('matricula_documentos').onDelete('SET NULL'); // anexo da matrícula, quando veio de lá
    t.string('arquivo', 200).notNullable();
    t.string('mime', 60).notNullable();
    t.binary('conteudo').notNullable();
    t.string('status', 12).notNullable(); // lendo | rascunho | falhou | confirmada | descartada
    t.jsonb('dados'); // rascunho da IA: não vale como histórico
    t.text('erro');
    t.string('modelo', 60);
    t.integer('tokens_entrada');
    t.integer('tokens_saida');
    t.integer('usuario_id').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.raw("CREATE UNIQUE INDEX historico_leituras_uma_uq ON historico_leituras (aluno_id) WHERE status IN ('lendo', 'rascunho')");
  // só entra aqui o que uma pessoa conferiu
  await knex.schema.createTable('historico_anos', (t) => {
    t.increments('id');
    t.integer('aluno_id').notNullable().references('id').inTable('alunos').onDelete('CASCADE');
    t.integer('leitura_id').references('id').inTable('historico_leituras').onDelete('SET NULL');
    t.string('serie', 40).notNullable();
    t.integer('ano').notNullable();
    t.string('escola', 200).notNullable();
    t.string('cidade', 100);
    t.string('uf', 2);
    t.string('resultado', 60);
    t.string('ch_total', 20);
    t.string('frequencia', 20);
    t.integer('conferido_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('conferido_em').defaultTo(knex.fn.now());
    t.unique(['aluno_id', 'ano', 'serie']);
  });
  await knex.schema.createTable('historico_anos_notas', (t) => {
    t.increments('id');
    t.integer('historico_ano_id').notNullable().references('id').inTable('historico_anos').onDelete('CASCADE');
    t.integer('ordem').notNullable();
    t.string('disciplina', 120).notNullable(); // como está no papel
    t.integer('disciplina_id').references('id').inTable('disciplinas').onDelete('SET NULL'); // equivalente na CSM
    t.string('nota', 30); // nota ou conceito, sem converter
    t.string('ch', 20);
  });
  await knex.schema.createTable('disciplina_equivalencias', (t) => {
    t.string('chave', 120).primary(); // nome de fora, sem acento e em minúsculas
    t.integer('disciplina_id').notNullable().references('id').inTable('disciplinas').onDelete('CASCADE');
  });
  await knex.schema.createTable('historico_eventos', (t) => {
    t.increments('id');
    t.integer('aluno_id').notNullable().references('id').inTable('alunos').onDelete('CASCADE');
    t.string('titulo', 200).notNullable();
    t.text('detalhe');
    t.integer('usuario_id').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('ocorrido_em').defaultTo(knex.fn.now());
  });
}
export async function down(knex) {
  for (const t of ['historico_eventos', 'disciplina_equivalencias', 'historico_anos_notas', 'historico_anos', 'historico_leituras']) await knex.schema.dropTable(t);
  await knex.schema.alterTable('matriculas', (t) => { t.dropColumn('historico_reconferencia'); });
}
