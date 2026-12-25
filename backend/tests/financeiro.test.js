import test from 'node:test';
import assert from 'node:assert/strict';
import { classificar, csv } from '../src/services/financeiroService.js';

const DIA = '2026-12-22'; // terça-feira
const s = (status, vencimento, mais = {}) => classificar({ status, vencimento, ...mais }, DIA).situacao;
test('vencida só depois de 2 dias úteis', () => {
  assert.equal(s('PENDING', '2026-12-18'), 'a_receber'); // sexta: o banco ainda pode avisar na terça
  assert.equal(s('PENDING', '2026-12-17'), 'vencido');
  assert.equal(s('OVERDUE', '2026-12-17'), 'vencido');
});
test('não cobra o que está sendo resolvido', () => {
  for (const x of [['UNDER_NEGOTIATION'], ['AWAITING_REGISTRATION'], ['OVERDUE', { na_escola: true }], ['OVERDUE', { comprovante: true }]]) {
    const r = classificar({ status: x[0], vencimento: '2026-11-10', ...x[1] }, DIA);
    assert.equal(r.situacao, 'a_receber'); assert.ok(r.nota);
  }
});
test('encerradas', () => {
  assert.equal(s('PAID', '2026-01-10'), 'recebido'); assert.equal(s('NEGOTIATION_COMPLETED', '2026-01-10'), 'cancelado'); assert.equal(s('REFUNDED', '2026-01-10'), 'estornado');
});
test('planilha: vírgula decimal, aspas e fórmula neutralizada', () => {
  assert.equal(csv(['a', 'b'], [[1234.5, '=1+1'], ['x;y', null]]), "\uFEFFa;b\r\n1234,50;'=1+1\r\n\"x;y\";\r\n");
});
