// Regra do Simulado no esquema de notas (estudo do SAE, 100% dos casos de 2026):
//  - substitui_menor_se_maior (esquema 15): o Sim. toma o lugar da nota vazia ou da menor nota positiva, se for maior.
//  - substitui_menor_sempre (esquema 16, Produção de Texto): o Sim. lançado toma o lugar da menor redação, mesmo sendo menor.
//  - nenhuma: o Sim. não entra na M. Geral.
// Não apaga nada; só acrescenta colunas e ajusta os dois esquemas de 2026.
export async function up(knex) {
  await knex.schema.alterTable('esquemas_notas', (t) => {
    t.string('regra_simulado', 30).notNullable().defaultTo('nenhuma');
    t.string('sigla_simulado', 12).notNullable().defaultTo('SIM');
  });
  await knex.raw("alter table esquemas_notas add constraint esquemas_notas_regra_sim_ck check (regra_simulado in ('nenhuma', 'substitui_menor_se_maior', 'substitui_menor_sempre'))");
  await knex('esquemas_notas').where({ id_sae: 15 }).update({ regra_simulado: 'substitui_menor_se_maior' });
  await knex('esquemas_notas').where({ id_sae: 16 }).update({ regra_simulado: 'substitui_menor_sempre' });
}

export async function down(knex) {
  await knex.raw('alter table esquemas_notas drop constraint if exists esquemas_notas_regra_sim_ck');
  await knex.schema.alterTable('esquemas_notas', (t) => { t.dropColumn('regra_simulado'); t.dropColumn('sigla_simulado'); });
}
