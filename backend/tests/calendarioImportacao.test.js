import test from 'node:test';
import assert from 'node:assert/strict';
import { montarDias, montarRascunho, validar } from '../src/services/calendarioImportacaoService.js';
import { LEGENDAS_PADRAO } from '../src/services/calendarioService.js';
const L = new Map(LEGENDAS_PADRAO.map((l) => [l.sigla, l]));
const base = { inicio: '2027-07-01', fim: '2027-07-31', bimestres: [] };
const dia = (r, d) => r.dias.find((x) => x.data === d);
test('recesso marca só os dias úteis; feriado dentro dele prevalece; sábado letivo conta', () => {
  const r = montarDias({ ...base, eventos: [{ legenda: 'F', inicio: '2027-07-07', fim: '2027-07-07', descricao: 'Feriado' }, { legenda: 'RE', inicio: '2027-07-05', fim: '2027-07-16', descricao: 'Recesso' }, { legenda: 'SL', inicio: '2027-07-24', fim: '2027-07-24', descricao: 'Reposição' }] }, L);
  assert.equal(dia(r, '2027-07-05').legenda, 'RE'); assert.equal(dia(r, '2027-07-10').legenda, 'S'); assert.equal(dia(r, '2027-07-07').legenda, 'F'); assert.equal(dia(r, '2027-07-24').letivo, true);
  assert.equal(r.dias.filter((d) => d.letivo).length, 13); // 22 dias úteis − 10 de recesso + 1 sábado
});
test('evento fora do período é contado, não gravado', () => { const r = montarDias({ ...base, eventos: [{ legenda: 'RE', inicio: '2027-06-29', fim: '2027-07-01', descricao: 'x' }] }, L); assert.equal(r.fora, 2); assert.equal(r.dias.length, 31); });
test('data torta da IA vira dúvida', () => { const r = montarRascunho({ ano: 2026, eventos: [{ tipo: 'feriado', inicio: '2027-13-45', fim: '', descricao: 'Torto' }], duvidas: [] }, 2027); assert.equal(r.eventos.length, 0); assert.ok(r.duvidas.some((x) => /Torto/.test(x)) && r.duvidas.some((x) => /2026/.test(x))); });
test('período fora do ano é recusado', () => assert.throws(() => validar({ inicio: '2027-02-01', fim: '2028-01-10' }, 2027, L), /2027/));
