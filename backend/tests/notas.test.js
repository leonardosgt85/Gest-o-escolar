// Cálculo de notas igual ao SAE (notasService). Casos reais do estudo do SAE (curso 706, Filosofia, 1º bimestre de 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { arredondar, truncar, compilarFormula, mediaBimestre, mediaFinal, resultadoAluno, mediaClasse } from '../src/services/notasService.js';

const FAIXAS = [{ ate: 0.24, resultado: 0 }, { ate: 0.74, resultado: 0.5 }, { ate: 1, resultado: 1 }];
const FORMULA = { media: 6, media_pos_rec: 6, num_fases: 4, calc_media_anual: 'media_fases', mf_a: 1, mf_b: 1, mf_c: 1, regra_rec_final: 'soma_e_substitui', regra_conselho: 'ignorar', perc_falta_reprova: 25, qtd_abaixo_media: 3, resultado_ate: 'aprovado_pp', resultado_acima: 'reprovado', usar_arredondamento: 'medias', casas_decimais: 1, arredonda_antes: true, nota_dispensa: 999, nota_maxima: 10 };
const E15 = { formula: '(PM + PB) / 2', regra_simulado: 'substitui_menor_se_maior' };
const E16 = { formula: '(SR1 + SR2) / 2', regra_simulado: 'substitui_menor_sempre' };
const mg = (e, notas) => mediaBimestre({ esquema: e, formula: FORMULA, faixas: FAIXAS, notas });

test('arredondamento padrão do SAE: ≤0,24 → ,0 · ≤0,74 → ,5 · resto → inteiro seguinte', () => {
  assert.deepEqual([7.24, 7.25, 7.5, 7.74, 7.75, 9.75, 4.75, 6.0, 10].map((v) => arredondar(v, FAIXAS)), [7, 7.5, 7.5, 7.5, 8, 10, 5, 6, 10]);
  assert.equal(truncar(6.83, 1), 6.8);
});

test('M. Geral do esquema 15: Sim. substitui a menor nota se for maior (casos reais do SAE)', () => {
  // [P.M., P.B., Sim., M. Geral bruta]  (null = não lançada)
  const casos = [
    [10, 7, null, 8.5], [8, 7, 5.5, 7.5], [3.5, 6, 5, 5.5], [8, 8.5, 10, 9.25], [8, null, 5, 6.5],
    [0, 9.5, 7.2, 4.75], [0, 4, 8, 4], [0, 0, 3, 1.5], [null, null, 8.18, 4.09], [7, 8, 7.78, 7.89],
    [10, 9.5, 6.6, 9.75], [7.5, 8, 6.1, 7.75], [10, 9, 6.6, 9.5],
  ];
  for (const [PM, PB, SIM, esperado] of casos) assert.equal(mg(E15, { PM, PB, SIM }).bruta, esperado, `${PM} / ${PB} / ${SIM}`);
  // exibida arredondada pela tabela padrão
  assert.equal(mg(E15, { PM: 10, PB: 9.5 }).nota, 10);
  assert.equal(mg(E15, { PM: 0, PB: 9.5, SIM: 7.2 }).nota, 5);
  // nada lançado → M. Geral vazia
  assert.equal(mg(E15, { SIM: 0 }).nota, null);
});

test('M. Geral do esquema 16 (SR): Sim. lançado substitui a menor redação, mesmo sendo menor', () => {
  assert.equal(mg(E16, { SR1: 8, SR2: 6, SIM: 5 }).bruta, 6.5);
  assert.equal(mg(E16, { SR1: 8, SR2: 6, SIM: 9 }).bruta, 8.5);
  assert.equal(mg(E16, { SR1: 8, SR2: 6 }).bruta, 7);
});

test('M. Geral sem regra de simulado: falta nota → vazia; dispensa (999) → dispensado', () => {
  const r = mg({ formula: '(PM + PB) / 2' }, { PM: 8 });
  assert.equal(r.nota, null);
  assert.deepEqual(r.faltando, ['PB']);
  assert.equal(mg(E15, { PM: 999, PB: 7 }).dispensado, true);
});

test('fórmula do esquema: funções, pesos e SE', () => {
  const s = { PM: 8, PB: 6, SIM: 9 };
  assert.equal(compilarFormula('(PM*2 + PB*3) / 5').calcular(s), 6.8);
  assert.equal(compilarFormula('MEDIA(PM; PB; XX)').calcular(s), 7);
  assert.equal(compilarFormula('MAX(PM, PB)').calcular(s), 8);
  assert.equal(compilarFormula('SE(SIM >= 7; MIN(10; (PM+PB)/2 + 0,5); (PM+PB)/2)').calcular(s), 7.5);
  assert.deepEqual(compilarFormula('(PM + PB) / 2').siglas, ['PM', 'PB']);
  assert.throws(() => compilarFormula('(PM + PB / 2'), /esperado/);
  assert.throws(() => compilarFormula('PM $ PB'), /inválida/);
});

test('média anual: soma ÷ 4 no fim do ano; durante o ano ÷ bimestres lançados', () => {
  assert.equal(mediaFinal({ fechadas: [7.5, null, null, null], formula: FORMULA, faixas: FAIXAS }).ma, 7.5);
  const r = mediaFinal({ fechadas: [7.5, 8, 6.5, 7], formula: FORMULA, faixas: FAIXAS });
  assert.equal(r.ma, 7.5); // 29 ÷ 4 = 7,25 → 7,5
  assert.equal(r.mf, 7.5);
  assert.equal(r.situacao, 'aprovado');
});

test('recuperação final (regra 50): a 1ª entra em MF = (MA×a + Rec×b) ÷ c; a 2ª substitui se maior', () => {
  const base = { fechadas: [4, 5, 5, 4], formula: FORMULA, faixas: FAIXAS }; // MA = 4,5
  assert.equal(mediaFinal(base).situacao, 'abaixo');
  assert.equal(mediaFinal({ ...base, finais: { rec1: 2 } }).mf, 6.5); // 4,5 + 2 (a=b=c=1)
  assert.equal(mediaFinal({ ...base, finais: { rec1: 1, rec2: 7 } }).mf, 7); // 5,5 < 6 → a 2ª (7) substitui
  assert.equal(mediaFinal({ ...base, finais: { rec1: 1, rec2: 5 } }).mf, 5.5); // a 2ª menor não substitui
  const mediaPonderada = { ...FORMULA, mf_a: 1, mf_b: 1, mf_c: 2 }; // (MA + Rec) ÷ 2
  assert.equal(mediaFinal({ ...base, formula: mediaPonderada, finais: { rec1: 8 } }).mf, 6.5); // 6,25 → 6,5
});

test('conselho de classe: ignorado na fórmula 2026; outras regras configuráveis', () => {
  const base = { fechadas: [5, 5, 5, 5], finais: { conselho: 8 }, faixas: FAIXAS };
  assert.equal(mediaFinal({ ...base, formula: FORMULA }).mf, 5);
  assert.equal(mediaFinal({ ...base, formula: { ...FORMULA, regra_conselho: 'mf_igual_conselho' } }).mf, 8);
  assert.equal(mediaFinal({ ...base, formula: { ...FORMULA, regra_conselho: 'media_conselho_mf' } }).mf, 6.5);
});

test('resultado: aprovado, com P.P. até 3 disciplinas, reprovado acima de 3 ou por falta (>25%)', () => {
  const d = (mf) => ({ mf, completo: true });
  assert.equal(resultadoAluno({ disciplinas: [d(7), d(6), d(8)], formula: FORMULA }).codigo, 'aprovado');
  assert.equal(resultadoAluno({ disciplinas: [d(5), d(5.5), d(4), d(8)], formula: FORMULA }).codigo, 'aprovado_pp');
  assert.equal(resultadoAluno({ disciplinas: [d(5), d(5), d(5), d(5), d(9)], formula: FORMULA }).codigo, 'reprovado');
  assert.equal(resultadoAluno({ disciplinas: [d(9)], percFaltas: 26, formula: FORMULA }).codigo, 'reprovado_falta');
  assert.equal(resultadoAluno({ disciplinas: [d(9), { mf: 7, completo: false }], formula: FORMULA }).codigo, 'cursando');
});

test('M. Classe: média simples das notas arredondadas, 2 casas (Filosofia 83,5 ÷ 10 = 8,35)', () => {
  assert.equal(mediaClasse([7.5, 10, 8, 9.5, 8.5, 8, 8, 8, 8, 8]), 8.35);
});
