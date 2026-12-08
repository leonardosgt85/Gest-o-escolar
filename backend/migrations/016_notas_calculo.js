// Estrutura de cálculo de notas igual à do SAE (Mhund):
//   Esquema de Notas (avaliações do bimestre + fórmula da M. Geral) -> nota fechada do bimestre
//   Fórmula do curso (média, média anual, recuperação final, conselho, resultado) -> resultado do ano
//   Arredondamento (faixas da parte decimal).
// Não apaga nada: diario_notas continua existindo (a cópia para as notas parciais vem na migration 017).
// Cria a configuração em uso no SAE em 2026: Arredondamento Padrão, Esquema 15 (Padrão), Esquema 16 (SR) e Fórmula 8.

export async function up(knex) {
  await knex.schema.createTable('arredondamentos', (t) => {
    t.increments('id');
    t.string('descricao', 60).notNullable();
    t.boolean('padrao').notNullable().defaultTo(false);
  });
  // parte decimal <= ate  ->  vira "resultado" (0 = ,0 · 0.5 = ,5 · 1 = inteiro seguinte)
  await knex.schema.createTable('arredondamento_faixas', (t) => {
    t.increments('id');
    t.integer('arredondamento_id').notNullable().references('id').inTable('arredondamentos').onDelete('CASCADE');
    t.decimal('ate', 4, 2).notNullable();
    t.decimal('resultado', 4, 2).notNullable();
    t.unique(['arredondamento_id', 'ate']);
  });
  await knex.raw('alter table arredondamento_faixas add constraint arredondamento_faixas_ck check (ate between 0 and 1 and resultado between 0 and 1)');

  await knex.schema.createTable('esquemas_notas', (t) => {
    t.increments('id');
    t.integer('ano').notNullable().index();
    t.string('descricao', 100).notNullable();
    t.text('formula').notNullable(); // M. Geral do bimestre, com as siglas das avaliações: (PM + PB) / 2
    t.boolean('padrao').notNullable().defaultTo(false);
    t.boolean('ativo').notNullable().defaultTo(true);
    t.boolean('homologado').notNullable().defaultTo(false); // homologado = não edita (como no SAE)
    t.string('protocolo', 40);
    t.integer('id_sae').unique();
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.raw('create unique index esquemas_notas_padrao_uq on esquemas_notas (ano) where padrao');

  await knex.schema.createTable('esquema_avaliacoes', (t) => {
    t.increments('id');
    t.integer('esquema_id').notNullable().references('id').inTable('esquemas_notas').onDelete('CASCADE');
    t.integer('seq').notNullable(); // posição (1–40), como no SAE
    t.string('sigla', 12).notNullable(); // nome usado na fórmula: PM, PB, SIM
    t.string('nome', 20).notNullable(); // exibido na coluna: P.M., P.B., Sim.
    t.string('tipo', 20).notNullable().defaultTo('nota');
    t.decimal('peso', 6, 2).notNullable().defaultTo(1);
    t.decimal('valor_min', 6, 2).notNullable().defaultTo(0);
    t.decimal('valor_max', 6, 2).notNullable().defaultTo(10);
    t.boolean('exibe_boletim').notNullable().defaultTo(true);
    t.unique(['esquema_id', 'seq']);
  });
  await knex.raw('create unique index esquema_avaliacoes_sigla_uq on esquema_avaliacoes (esquema_id, lower(sigla))');
  await knex.raw("alter table esquema_avaliacoes add constraint esquema_avaliacoes_ck check (tipo in ('nota', 'recuperacao', 'conceito') and seq between 1 and 40 and valor_max > valor_min)");

  await knex.schema.createTable('formulas_notas', (t) => {
    t.increments('id');
    t.integer('ano').notNullable().index();
    t.string('descricao', 100).notNullable();
    t.boolean('padrao').notNullable().defaultTo(false);
    t.boolean('ativo').notNullable().defaultTo(true);
    t.decimal('media', 5, 2).notNullable().defaultTo(6);
    t.string('nome_fase', 20).notNullable().defaultTo('Bimestre');
    t.integer('num_fases').notNullable().defaultTo(4);
    t.string('nome_aval_final', 40).notNullable().defaultTo('Recuperação Final');
    t.string('calc_media_anual', 20).notNullable().defaultTo('media_fases'); // media_fases | soma
    t.decimal('mf_a', 6, 2).notNullable().defaultTo(1); // MF = (MA × a + Rec × b) ÷ c
    t.decimal('mf_b', 6, 2).notNullable().defaultTo(1);
    t.decimal('mf_c', 6, 2).notNullable().defaultTo(1);
    t.string('regra_rec_final', 30).notNullable().defaultTo('soma_e_substitui');
    t.string('regra_conselho', 30).notNullable().defaultTo('ignorar');
    t.decimal('media_pos_rec', 5, 2).notNullable().defaultTo(6);
    t.integer('max_disc_rec').notNullable().defaultTo(99);
    t.decimal('perc_falta_reprova', 5, 2).notNullable().defaultTo(25);
    t.integer('qtd_abaixo_media').notNullable().defaultTo(3);
    t.string('resultado_ate', 30).notNullable().defaultTo('aprovado_pp');
    t.string('resultado_acima', 30).notNullable().defaultTo('reprovado');
    t.integer('arredondamento_id').references('id').inTable('arredondamentos').onDelete('SET NULL');
    t.string('usar_arredondamento', 20).notNullable().defaultTo('medias'); // nao | medias | todas
    t.integer('casas_decimais').notNullable().defaultTo(1);
    t.boolean('arredonda_antes').notNullable().defaultTo(true);
    t.decimal('nota_dispensa', 6, 2).notNullable().defaultTo(999);
    t.decimal('nota_maxima', 6, 2).notNullable().defaultTo(10);
    t.integer('id_sae').unique();
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
  await knex.raw('create unique index formulas_notas_padrao_uq on formulas_notas (ano) where padrao');
  await knex.raw(`alter table formulas_notas add constraint formulas_notas_ck check (
    calc_media_anual in ('media_fases', 'soma')
    and regra_rec_final in ('nenhuma', 'soma_e_substitui', 'substitui_se_maior', 'formula')
    and regra_conselho in ('ignorar', 'mf_igual_conselho', 'conselho_mais_mf', 'media_conselho_mf', 'ma2_conselho')
    and usar_arredondamento in ('nao', 'medias', 'todas')
    and resultado_ate in ('aprovado', 'aprovado_pp', 'reprovado', 'conselho')
    and resultado_acima in ('aprovado', 'aprovado_pp', 'reprovado', 'conselho')
    and num_fases between 1 and 15 and mf_c <> 0 and casas_decimais between 0 and 2)`);

  // vínculos: fórmula na turma; esquema na disciplina (matriz da série ou componente da turma). Vazio = padrão do ano.
  await knex.schema.alterTable('turmas', (t) => { t.integer('formula_id').references('id').inTable('formulas_notas').onDelete('SET NULL'); });
  await knex.schema.alterTable('matriz_curricular', (t) => { t.integer('esquema_id').references('id').inTable('esquemas_notas').onDelete('SET NULL'); });
  await knex.schema.alterTable('turma_componentes', (t) => { t.integer('esquema_id').references('id').inTable('esquemas_notas').onDelete('SET NULL'); });

  // notas parciais: uma linha por avaliação (não colunas nt1…nt40)
  await knex.schema.createTable('diario_notas_parciais', (t) => {
    t.integer('turma_id').notNullable().references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('disciplina_id').notNullable().references('id').inTable('disciplinas').onDelete('RESTRICT');
    t.integer('bimestre').notNullable();
    t.integer('aluno_id').notNullable().references('id').inTable('alunos').onDelete('CASCADE');
    t.integer('avaliacao_id').notNullable().references('id').inTable('esquema_avaliacoes').onDelete('RESTRICT');
    t.decimal('valor', 6, 2).notNullable();
    t.integer('lancado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('updated_at').defaultTo(knex.fn.now());
    t.primary(['turma_id', 'disciplina_id', 'bimestre', 'aluno_id', 'avaliacao_id']);
  });
  // Exame/Rec. Final: Nota 1, Nota 2 e Conselho de Classe
  await knex.schema.createTable('diario_notas_finais', (t) => {
    t.integer('turma_id').notNullable().references('id').inTable('turmas').onDelete('CASCADE');
    t.integer('disciplina_id').notNullable().references('id').inTable('disciplinas').onDelete('RESTRICT');
    t.integer('aluno_id').notNullable().references('id').inTable('alunos').onDelete('CASCADE');
    t.decimal('rec1', 6, 2);
    t.decimal('rec2', 6, 2);
    t.decimal('conselho', 6, 2);
    t.integer('lancado_por').references('id').inTable('usuarios').onDelete('SET NULL');
    t.timestamp('updated_at').defaultTo(knex.fn.now());
    t.primary(['turma_id', 'disciplina_id', 'aluno_id']);
  });

  /* ---------- configuração do SAE em 2026 ---------- */
  const [arr] = await knex('arredondamentos').insert({ descricao: 'ARREDONDAMENTO PADRÃO', padrao: true }).returning('id');
  await knex('arredondamento_faixas').insert([{ ate: 0.24, resultado: 0 }, { ate: 0.74, resultado: 0.5 }, { ate: 1, resultado: 1 }].map((f) => ({ ...f, arredondamento_id: arr.id })));

  const [e15] = await knex('esquemas_notas').insert({ ano: 2026, descricao: 'Esquema de Notas Padrão 2026', formula: '(PM + PB) / 2', padrao: true, homologado: false, id_sae: 15 }).returning('id');
  await knex('esquema_avaliacoes').insert([
    { seq: 1, sigla: 'PM', nome: 'P.M.' }, { seq: 2, sigla: 'PB', nome: 'P.B.' }, { seq: 5, sigla: 'SIM', nome: 'Sim.' },
  ].map((a) => ({ ...a, esquema_id: e15.id, tipo: 'nota', peso: 1, valor_min: 0, valor_max: 10 })));
  const [e16] = await knex('esquemas_notas').insert({ ano: 2026, descricao: 'Esquema de Notas - SR (Produção de Texto)', formula: '(SR1 + SR2) / 2', padrao: false, id_sae: 16 }).returning('id');
  await knex('esquema_avaliacoes').insert([
    { seq: 3, sigla: 'SR1', nome: 'SR1' }, { seq: 4, sigla: 'SR2', nome: 'SR2' }, { seq: 5, sigla: 'SIM', nome: 'Sim.' },
  ].map((a) => ({ ...a, esquema_id: e16.id, tipo: 'nota', peso: 1, valor_min: 0, valor_max: 10 })));
  // Produção de Texto 2026 usa o esquema SR
  await knex.raw(`update matriz_curricular m set esquema_id = ? from disciplinas d
    where d.id = m.disciplina_id and m.ano = 2026 and translate(lower(d.nome), 'çãõáéíóú', 'caoaeiou') like 'producao de texto%'`, [e16.id]);

  await knex('formulas_notas').insert({
    ano: 2026, descricao: 'Fórmula Padrão 2026', padrao: true, id_sae: 8, media: 6, num_fases: 4, nome_fase: 'Bimestre',
    nome_aval_final: 'Recuperação Final', calc_media_anual: 'media_fases', mf_a: 1, mf_b: 1, mf_c: 1,
    regra_rec_final: 'soma_e_substitui', regra_conselho: 'ignorar', media_pos_rec: 6, max_disc_rec: 99, perc_falta_reprova: 25,
    qtd_abaixo_media: 3, resultado_ate: 'aprovado_pp', resultado_acima: 'reprovado', arredondamento_id: arr.id,
    usar_arredondamento: 'medias', casas_decimais: 1, arredonda_antes: true, nota_dispensa: 999, nota_maxima: 10,
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('diario_notas_finais');
  await knex.schema.dropTableIfExists('diario_notas_parciais');
  await knex.schema.alterTable('turma_componentes', (t) => t.dropColumn('esquema_id'));
  await knex.schema.alterTable('matriz_curricular', (t) => t.dropColumn('esquema_id'));
  await knex.schema.alterTable('turmas', (t) => t.dropColumn('formula_id'));
  await knex.schema.dropTableIfExists('formulas_notas');
  await knex.schema.dropTableIfExists('esquema_avaliacoes');
  await knex.schema.dropTableIfExists('esquemas_notas');
  await knex.schema.dropTableIfExists('arredondamento_faixas');
  await knex.schema.dropTableIfExists('arredondamentos');
}
