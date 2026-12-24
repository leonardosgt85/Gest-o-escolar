// Histórico escolar dos anos anteriores, igual ao SAE (/HistoricoEscolarCR).
// historico_escolar = um curso/ano do aluno (chave do SAE: HistaluId → id_sae; pode haver mais de um no mesmo ano).
// historico_notas   = notas finais por disciplina desse curso (chave do SAE: notaId → id_sae).
// Não destrutiva: só cria tabelas novas.
export async function up(knex) {
  await knex.schema.createTable('historico_escolar', (t) => {
    t.increments('id');
    t.integer('aluno_id').notNullable().references('id').inTable('alunos').onDelete('CASCADE');
    t.integer('ano').notNullable();
    t.string('resultado_codigo', 4); // código do SAE (A, R, Z, L…); "I" se repete (Incompleto/Indeferido), por isso o texto vai junto
    t.string('resultado', 60);
    t.string('resultado_especifico', 120);
    t.decimal('frequencia', 5, 2);
    t.date('data_ingresso');
    t.date('data_resultado');
    t.string('serie', 60).notNullable(); // texto do SAE, ex.: "4º ano Ens.Fund."
    t.string('serie_especifica', 120);
    t.string('nivel_ensino', 60);
    t.string('escola', 150);
    t.string('cidade', 80);
    t.specificType('uf', 'char(2)');
    t.integer('carga_horaria_h').notNullable().defaultTo(0);
    t.integer('carga_horaria_min').notNullable().defaultTo(0);
    t.text('obs_fundamental');
    t.text('obs_medio');
    t.text('obs_geral');
    t.string('origem', 20).notNullable().defaultTo('sae');
    t.integer('id_sae').unique(); // HistaluId
    t.integer('curso_sae');
    t.string('fase_sae', 20);
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
    t.index(['aluno_id', 'ano']);
  });
  await knex.raw("alter table historico_escolar add constraint historico_escolar_origem_ck check (origem in ('sae', 'csm', 'manual', 'outra_escola'))");

  await knex.schema.createTable('historico_notas', (t) => {
    t.increments('id');
    t.integer('historico_id').notNullable().references('id').inTable('historico_escolar').onDelete('CASCADE');
    t.integer('disciplina_id').references('id').inTable('disciplinas').onDelete('SET NULL');
    t.string('disciplina_nome', 100).notNullable(); // nome como veio do SAE
    t.string('nota', 10); // texto: número ("9,50") ou conceito
    t.decimal('nota_num', 6, 2); // valor numérico quando houver
    t.integer('ch_h').notNullable().defaultTo(0);
    t.integer('ch_min').notNullable().defaultTo(0);
    t.integer('faltas_h');
    t.integer('faltas_min');
    t.string('origem', 30);
    t.string('area', 60);
    t.string('grupo_formativo', 60);
    t.integer('id_sae').unique(); // notaId
    t.integer('materia_sae'); // idMateria
  });
  await knex.raw('create unique index historico_notas_disc_uq on historico_notas (historico_id, lower(disciplina_nome))');
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('historico_notas');
  await knex.schema.dropTableIfExists('historico_escolar');
}
