// Calendário escolar, horário de aula, grade semanal, ajustes de aula e componentes por turma (C.H.).
// Os nomes de tabelas e colunas seguem o seed 020_sae_calendario_matriz.js (carga do SAE) e as chaves de onConflict dele.
// id_sae: código do SAE, único quando preenchido, para a importação rodar de novo sem duplicar.
// A C.H. da matriz é em hora-aula (unidade_ch = 'hora_aula').

export async function up(knex) {
  // Legendas dos dias (L, SL, IB, TB, NL, F, RE, PL, S, D)
  await knex.schema.createTable('calendario_legendas', (t) => {
    t.string('sigla', 4).primary();
    t.string('descricao', 60).notNullable();
    t.boolean('letivo').notNullable().defaultTo(false);
    t.string('cor', 9);
    t.boolean('ativo').notNullable().defaultTo(true);
  });

  await knex.schema.createTable('calendarios', (t) => {
    t.increments('id');
    t.integer('ano').notNullable().index();
    t.string('descricao', 100).notNullable();
    t.date('data_inicio').notNullable();
    t.date('data_fim').notNullable();
    t.boolean('sabado_letivo').notNullable().defaultTo(false);
    t.boolean('domingo_letivo').notNullable().defaultTo(false);
    t.boolean('padrao').notNullable().defaultTo(false);
    t.boolean('ativo').notNullable().defaultTo(true);
    t.integer('id_sae').unique();
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.raw('alter table calendarios add constraint calendarios_periodo_ck check (data_fim >= data_inicio)');
  await knex.raw('create unique index calendarios_padrao_ano_uq on calendarios (ano) where padrao');

  await knex.schema.createTable('calendario_dias', (t) => {
    t.integer('calendario_id').notNullable().references('id').inTable('calendarios').onDelete('CASCADE');
    t.date('data').notNullable();
    t.string('legenda', 4).notNullable().references('sigla').inTable('calendario_legendas').onUpdate('CASCADE').onDelete('RESTRICT');
    t.boolean('letivo').notNullable().defaultTo(false);
    t.string('observacao', 200);
    t.primary(['calendario_id', 'data']);
  });

  await knex.schema.createTable('horarios_aula', (t) => {
    t.increments('id');
    t.string('descricao', 80).notNullable();
    t.string('turno', 30);
    t.integer('tolerancia_min');
    t.boolean('ativo').notNullable().defaultTo(true);
    t.integer('id_sae').unique();
  });

  await knex.schema.createTable('horarios_aula_tempos', (t) => {
    t.integer('horario_id').notNullable().references('id').inTable('horarios_aula').onDelete('CASCADE');
    t.integer('aula').notNullable();
    t.time('inicio').notNullable();
    t.time('fim').notNullable();
    t.boolean('intervalo_apos').notNullable().defaultTo(false);
    t.primary(['horario_id', 'aula']);
  });
  await knex.raw('alter table horarios_aula_tempos add constraint horarios_aula_tempos_ck check (fim > inicio and aula > 0)');

  // Colunas novas em tabelas existentes
  await knex.schema.alterTable('turmas', (t) => {
    t.integer('calendario_id').references('id').inTable('calendarios').onDelete('SET NULL');
    t.integer('horario_aula_id').references('id').inTable('horarios_aula').onDelete('SET NULL');
    t.date('data_inicio');
    t.date('data_fim');
    t.integer('minutos_hora_aula').notNullable().defaultTo(45);
    t.integer('id_sae').unique();
  });
  await knex.raw('alter table turmas add constraint turmas_minutos_hora_aula_ck check (minutos_hora_aula >= 0)');
  await knex.schema.alterTable('disciplinas', (t) => {
    t.integer('id_sae').unique();
  });
  await knex.schema.alterTable('matriz_curricular', (t) => {
    t.jsonb('ch_fases'); // ex.: [50,50,50,50] (C.H. por bimestre)
    t.string('unidade_ch', 20).notNullable().defaultTo('hora_aula');
  });
  await knex.raw("alter table matriz_curricular add constraint matriz_unidade_ch_ck check (unidade_ch in ('hora_aula', 'hora_relogio'))");

  // Fases (bimestres): turma_id nulo = vale para o calendário todo; com turma = exceção só daquela turma
  await knex.schema.createTable('calendario_fases', (t) => {
    t.increments('id');
    t.integer('calendario_id').notNullable().references('id').inTable('calendarios').onDelete('CASCADE');
    t.integer('turma_id').references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('numero').notNullable();
    t.string('nome', 40).notNullable().defaultTo('Bimestre');
    t.date('inicio').notNullable();
    t.date('fim');
  });
  await knex.raw('alter table calendario_fases add constraint calendario_fases_ck check (numero between 1 and 5 and (fim is null or fim >= inicio))');
  await knex.raw('create unique index calendario_fases_uq on calendario_fases (calendario_id, coalesce(turma_id, 0), numero)');

  // Grade semanal da turma (versões por vigente_desde)
  await knex.schema.createTable('grade_horaria', (t) => {
    t.increments('id');
    t.integer('turma_id').notNullable().references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('dia_semana').notNullable(); // 1=seg … 7=dom
    t.integer('aula').notNullable();
    t.integer('disciplina_id').notNullable().references('id').inTable('disciplinas').onDelete('RESTRICT');
    t.integer('professor_id').references('id').inTable('usuarios').onDelete('SET NULL');
    t.date('vigente_desde').notNullable();
    t.unique(['turma_id', 'dia_semana', 'aula', 'vigente_desde']);
  });
  await knex.raw('alter table grade_horaria add constraint grade_horaria_ck check (dia_semana between 1 and 7 and aula > 0)');

  // Ajustes pontuais nas aulas previstas
  await knex.schema.createTable('aula_ajustes', (t) => {
    t.increments('id');
    t.integer('turma_id').notNullable().references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('disciplina_id').references('id').inTable('disciplinas').onDelete('CASCADE');
    t.date('data').notNullable();
    t.integer('aula');
    t.string('tipo', 12).notNullable();
    t.string('motivo', 200);
    t.integer('criado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.index(['turma_id', 'data']);
  });
  await knex.raw("alter table aula_ajustes add constraint aula_ajustes_ck check (tipo in ('cancelada', 'extra') and (tipo <> 'extra' or disciplina_id is not null) and (aula is null or aula > 0))");

  // Componentes da turma: só quando a turma foge da matriz da série
  await knex.schema.createTable('turma_componentes', (t) => {
    t.integer('turma_id').notNullable().references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('disciplina_id').notNullable().references('id').inTable('disciplinas').onDelete('RESTRICT');
    t.integer('carga_horaria');
    t.integer('aulas_semana');
    t.string('tipo', 12).notNullable().defaultTo('curricular');
    t.integer('id_sae').unique();
    t.primary(['turma_id', 'disciplina_id']);
  });
  await knex.raw("alter table turma_componentes add constraint turma_componentes_ck check (tipo in ('curricular', 'extra'))");
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('turma_componentes');
  await knex.schema.dropTableIfExists('aula_ajustes');
  await knex.schema.dropTableIfExists('grade_horaria');
  await knex.schema.dropTableIfExists('calendario_fases');
  await knex.raw('alter table matriz_curricular drop constraint if exists matriz_unidade_ch_ck');
  await knex.schema.alterTable('matriz_curricular', (t) => { t.dropColumn('unidade_ch'); t.dropColumn('ch_fases'); });
  await knex.schema.alterTable('disciplinas', (t) => t.dropColumn('id_sae'));
  await knex.raw('alter table turmas drop constraint if exists turmas_minutos_hora_aula_ck');
  await knex.schema.alterTable('turmas', (t) => {
    t.dropColumn('id_sae'); t.dropColumn('minutos_hora_aula'); t.dropColumn('data_fim'); t.dropColumn('data_inicio');
    t.dropColumn('horario_aula_id'); t.dropColumn('calendario_id');
  });
  await knex.schema.dropTableIfExists('horarios_aula_tempos');
  await knex.schema.dropTableIfExists('horarios_aula');
  await knex.schema.dropTableIfExists('calendario_dias');
  await knex.schema.dropTableIfExists('calendarios');
  await knex.schema.dropTableIfExists('calendario_legendas');
}
