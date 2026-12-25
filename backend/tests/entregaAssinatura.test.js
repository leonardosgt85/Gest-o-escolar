import test from 'node:test';
import assert from 'node:assert/strict';
import { esperaReenvio, situacaoEntrega } from '../src/services/entregaAssinatura.js';

const a = (retorno = {}, status = 'enviado') => ({ status, provedor: 'autentique', retorno });
test('sem confirmação do provedor não diz que foi enviado', () => { assert.equal(situacaoEntrega(a()), 'sem_confirmacao'); });
test('enviado, entregue e aberto seguem o que o Autentique informa', () => {
  assert.equal(situacaoEntrega(a({ entrega: { enviado: 'x' } })), 'enviado');
  assert.equal(situacaoEntrega(a({ entrega: { enviado: 'x', entregue: 'x' } })), 'entregue');
  assert.equal(situacaoEntrega(a({ entrega: { enviado: 'x', entregue: 'x', aberto: 'x' } })), 'aberto');
});
test('e-mail devolvido vira falha; depois do reenvio, só uma devolução nova conta', () => {
  assert.equal(situacaoEntrega(a({ entrega: { enviado: 'x', recusado: 't1' } })), 'falhou');
  const re = { reenviado_em: '2026-12-25T12:00:00Z', recusa_anterior: 't1' };
  assert.equal(situacaoEntrega(a({ ...re, entrega: { recusado: 't1' } })), 'reenviado');
  assert.equal(situacaoEntrega(a({ ...re, entrega: { recusado: 't2' } })), 'falhou');
});
test('documento assinado ou cancelado não tem entrega pendente', () => { assert.equal(situacaoEntrega(a({}, 'assinado')), null); assert.equal(situacaoEntrega(a({}, 'cancelado')), null); });
test('reenvio espera 2 minutos', () => {
  const t = Date.parse('2026-12-25T12:00:00Z');
  assert.equal(esperaReenvio(a({ reenviado_em: '2026-12-25T12:00:00Z' }), t + 30_000), 90);
  assert.equal(esperaReenvio(a({ reenviado_em: '2026-12-25T12:00:00Z' }), t + 120_000), 0);
  assert.equal(esperaReenvio(a(), t), 0);
});
