// Regras do calendário escolar (calendarioService).
// Parte 1: regras puras, sem banco (sempre rodam).
// Parte 2: aceites com os dados do SAE (seed 020). Rodam só com CSM_TEST_DB=1 e um banco com a migration 015 e o seed:
//   CSM_TEST_DB=1 npm test        (usa o .env / DB_* do ambiente; o teste restaura o que altera)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bimestrePorMes, bimestreDe, resolverFases, versaoDaGrade, calcularPrevistas, situacaoCH, legendaPadrao,
  diaSemana, datasEntre, pascoa, feriadoNoAno, metaDaFase, intervaloMes,
} from '../src/services/calendarioService.js';

/* ---------- Parte 1: regras puras ---------- */
test('dia da semana 1=seg … 7=dom', () => {
  assert.equal(diaSemana('2026-12-07'), 1);
  assert.equal(diaSemana('2026-12-12'), 6);
  assert.equal(diaSemana('2026-12-13'), 7);
});

test('regra 3: dia útil L, sábado S, domingo D (ou letivos pela regra do calendário)', () => {
  assert.deepEqual(legendaPadrao('2026-12-07'), { legenda: 'L', letivo: true });
  assert.deepEqual(legendaPadrao('2026-12-12'), { legenda: 'S', letivo: false });
  assert.deepEqual(legendaPadrao('2026-12-13'), { legenda: 'D', letivo: false });
  assert.deepEqual(legendaPadrao('2026-12-12', { sabado_letivo: true }), { legenda: 'SL', letivo: true });
});

test('feriados móveis acompanham a Páscoa; fixos mantêm dia e mês', () => {
  assert.equal(pascoa(2026), '2026-04-05');
  assert.equal(pascoa(2027), '2027-03-28');
  assert.equal(feriadoNoAno('2026-04-03', 2027), '2027-03-26'); // Sexta-feira Santa
  assert.equal(feriadoNoAno('2026-04-02', 2028), '2028-04-13'); // Quinta-feira Santa
  assert.equal(feriadoNoAno('2026-02-17', 2027), '2027-02-09'); // Carnaval (terça)
  assert.equal(feriadoNoAno('2026-04-21', 2027), '2027-04-21'); // Tiradentes
  assert.equal(feriadoNoAno('2024-02-29', 2025), null);
});

test('regra 4: bimestre pelo mês quando não há fases', () => {
  assert.deepEqual([1, 4, 5, 7, 8, 9, 10, 12].map((m) => bimestrePorMes(`2026-${String(m).padStart(2, '0')}-10`)), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual(bimestreDe('2026-05-10'), { numero: 2, origem: 'mes' });
});

test('regra 4: fase sem fim vai até a véspera da próxima; a última até o fim da turma', () => {
  const f = resolverFases([{ numero: 2, inicio: '2025-04-28' }, { numero: 1, inicio: '2025-01-27' }, { numero: 3, inicio: '2025-07-28' }, { numero: 4, inicio: '2025-10-02' }], '2025-12-16');
  assert.deepEqual(f.map((x) => [x.numero, x.inicio, x.fim]), [[1, '2025-01-27', '2025-04-27'], [2, '2025-04-28', '2025-07-27'], [3, '2025-07-28', '2025-10-01'], [4, '2025-10-02', '2025-12-16']]);
  assert.equal(bimestreDe('2025-04-28', { fasesCalendario: f }).numero, 2);
  assert.equal(bimestreDe('2025-04-27', { fasesCalendario: f }).numero, 1);
});

test('regra 4: fase da turma prevalece sobre a do calendário', () => {
  const cal = resolverFases([{ numero: 1, inicio: '2025-01-27' }, { numero: 2, inicio: '2025-04-28' }], '2025-12-30');
  const tur = resolverFases([{ numero: 1, inicio: '2025-01-27' }, { numero: 2, inicio: '2025-05-05' }], '2025-12-30');
  assert.deepEqual(bimestreDe('2025-04-30', { fasesTurma: tur, fasesCalendario: cal }), { numero: 1, origem: 'turma' });
  assert.deepEqual(bimestreDe('2025-04-30', { fasesCalendario: cal }), { numero: 2, origem: 'calendario' });
});

test('regra 10: datas anteriores usam a versão anterior da grade', () => {
  const v = new Map([['2026-02-01', ['A']], ['2026-08-01', ['B']]]);
  assert.deepEqual(versaoDaGrade(v, '2026-03-10'), ['A']);
  assert.deepEqual(versaoDaGrade(v, '2026-08-01'), ['B']);
  assert.deepEqual(versaoDaGrade(v, '2026-01-15'), ['A']); // antes da primeira versão vale a primeira
});

test('regra 5: previstas = dias letivos × grade − canceladas + extras', () => {
  // semana de 07 a 13/12/2026; quarta (09) não letiva
  const dias = [...datasEntre('2026-12-07', '2026-12-13')].map((data) => ({ data, letivo: diaSemana(data) <= 5 && data !== '2026-12-09' }));
  const grade = [];
  for (let ds = 1; ds <= 5; ds++) { grade.push({ dia_semana: ds, aula: 1, disciplina_id: 10 }, { dia_semana: ds, aula: 2, disciplina_id: 20 }); }
  const versoes = new Map([['2026-01-01', grade]]);
  const total = (ajustes = [], disciplinaId = null) => {
    const m = calcularPrevistas({ dias, versoes, ajustes, disciplinaId });
    const t = {}; for (const x of m.values()) for (const [d, n] of x) t[d] = (t[d] || 0) + n; return t;
  };
  assert.deepEqual(total(), { 10: 4, 20: 4 });
  assert.deepEqual(total([{ data: '2026-12-07', tipo: 'cancelada', disciplina_id: null, aula: null }]), { 10: 3, 20: 3 }); // dia todo
  assert.deepEqual(total([{ data: '2026-12-08', tipo: 'cancelada', disciplina_id: 20, aula: null }]), { 10: 4, 20: 3 });
  assert.deepEqual(total([{ data: '2026-12-12', tipo: 'extra', disciplina_id: 10, aula: null }]), { 10: 5, 20: 4 }); // sábado de reposição
  assert.deepEqual(total([], 20), { 20: 4 });
});

test('regra 5: sem grade usa a matriz (aulas_semana ÷ dias)', () => {
  const dias = [...datasEntre('2026-12-07', '2026-12-11')].map((data) => ({ data, letivo: true }));
  const m = calcularPrevistas({ dias, versoes: new Map(), matriz: [{ disciplina_id: 1, aulas_semana: 4, dias_semana: [1, 3] }] });
  let s = 0; for (const x of m.values()) s += x.get(1) || 0;
  assert.equal(s, 4);
});

test('regra 6: meta do bimestre por ch_fases ou anual ÷ nº de fases', () => {
  assert.equal(metaDaFase({ anual: 160, ch_fases: null }, null, 4), 160);
  assert.equal(metaDaFase({ anual: 160, ch_fases: null }, 2, 4), 40);
  assert.equal(metaDaFase({ anual: 160, ch_fases: [30, 50, 40, 40] }, 2, 4), 50);
  assert.equal(metaDaFase({ anual: null }, 1, 4), null);
});

test('regra 8: déficit, ok e excesso (tolerância configurável)', () => {
  assert.equal(situacaoCH(100, 99), 'deficit');
  assert.equal(situacaoCH(100, 100), 'ok');
  assert.equal(situacaoCH(100, 110), 'ok');
  assert.equal(situacaoCH(100, 111), 'excesso');
  assert.equal(situacaoCH(100, 111, 20), 'ok');
  assert.equal(situacaoCH(null, 50), 'sem_meta');
  assert.equal(situacaoCH(0, 128), 'sem_meta'); // C.H. zerada (ex.: Química da 706)
});

test('intervalo do mês', () => {
  assert.deepEqual(intervaloMes('2026-02'), { de: '2026-02-01', ate: '2026-02-28' });
  assert.deepEqual(intervaloMes('2026-12'), { de: '2026-12-01', ate: '2026-12-31' });
});

/* ---------- Parte 2: aceites com os dados do SAE ---------- */
const comBanco = process.env.CSM_TEST_DB === '1';
test('aceites com os dados do SAE (seed 020)', { skip: !comBanco && 'defina CSM_TEST_DB=1 com o banco do seed 020' }, async (t) => {
  const { db } = await import('../src/db.js');
  const cal = await import('../src/services/calendarioService.js');
  try {
    const c26 = await db('calendarios').where({ id_sae: 6 }).first();
    if (!c26) { t.skip('seed 020 não aplicado'); return; }
    const t706 = await db('turmas').where({ id_sae: 706 }).first();
    const nomes = new Map((await db('disciplinas').select('id', 'nome')).map((d) => [d.id, d.nome]));
    const porNome = async () => { const p = await cal.previstas(t706, {}); const o = { total: 0 }; for (const [d, n] of p.total) { o[nomes.get(d)] = n; o.total += n; } return o; };

    await t.test('calendário 2026: 318 dias, 215 letivos', async () => {
      const r = await db('calendario_dias').where({ calendario_id: c26.id }).select(db.raw('count(*)::int n, count(*) filter (where letivo)::int l')).first();
      assert.deepEqual([r.n, r.l], [318, 215]);
    });
    await t.test('turma 706: 30 tempos na grade', async () => {
      assert.equal(Number((await db('grade_horaria').where({ turma_id: t706.id }).count('* as n').first()).n), 30);
    });

    const recesso = [...cal.datasEntre('2026-07-13', '2026-07-24')].filter((d) => cal.diaSemana(d) <= 5);
    const antes = await db('calendario_dias').where({ calendario_id: c26.id }).whereIn('data', recesso);
    try {
      await t.test('706 sem recesso: 1.290 previstas', async () => {
        assert.equal((await porNome()).total, 1290);
      });
      await t.test('706 com recesso 13–24/07 (RE): 1.230 (Mat 205, Bio 124, Fís 123, Filo 40)', async () => {
        await cal.salvarDias(c26.id, { datas: recesso, legenda: 'RE' });
        const o = await porNome();
        assert.deepEqual([o.total, o['MATEMÁTICA'], o['BIOLOGIA'], o['FÍSICA'], o['FILOSOFIA']], [1230, 205, 124, 123, 40]);
      });
    } finally {
      for (const d of antes) await db('calendario_dias').where({ calendario_id: d.calendario_id, data: d.data }).update({ legenda: d.legenda, letivo: d.letivo, observacao: d.observacao });
    }

    await t.test('28/04/2025 cai no 2º bimestre pelas fases importadas', async () => {
      const t25 = await db('turmas').where({ ano: 2025 }).whereNotNull('calendario_id').first();
      assert.equal((await cal.bimestreDaData(t25, '2025-04-28')).numero, 2);
    });
    await t.test('lançamento num feriado (21/04/2026) é recusado com mensagem clara', async () => {
      const r = await cal.avaliarLancamento(t706, [...nomes.keys()][0], '2026-04-21');
      assert.match(r.bloqueio || '', /21\/04\/2026 não é dia letivo: feriado/);
    });
  } finally {
    await db.destroy();
  }
});

test('horário: tempo fora da faixa do turno gera aviso (Integral sem restrição)', async () => {
  const { avisosTempos } = await import('../src/services/calendarioService.js');
  assert.deepEqual(avisosTempos('Matutino', [{ aula: 1, inicio: '07:00', fim: '07:45' }]), []);
  assert.equal(avisosTempos('Matutino', [{ aula: 7, inicio: '19:00', fim: '19:45' }])[0], 'Aula 7 fora do turno Matutino (06:00–13:00).');
  assert.equal(avisosTempos('Vespertino', [{ aula: 1, inicio: '11:00', fim: '11:45' }]).length, 1);
  assert.deepEqual(avisosTempos('Integral', [{ aula: 1, inicio: '19:00', fim: '19:45' }]), []);
});
