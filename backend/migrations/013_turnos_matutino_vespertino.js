// Turnos passam a ser exibidos e gravados como Matutino / Vespertino (antes Manhã / Tarde). Integral não muda.
const TABELAS = ['turmas', 'matriculas', 'precos_serie'];

async function trocar(knex, de, para) {
  for (const t of TABELAS) {
    if (!(await knex.schema.hasTable(t))) continue;
    for (const [a, b] of Object.entries(de)) await knex(t).where('turno', a).update({ turno: para[b] ?? b });
  }
}

export async function up(knex) {
  await trocar(knex, { 'Manhã': 'Matutino', Manha: 'Matutino', 'manhã': 'Matutino', Tarde: 'Vespertino', tarde: 'Vespertino' }, {});
}

export async function down(knex) {
  await trocar(knex, { Matutino: 'Manhã', Vespertino: 'Tarde' }, {});
}
