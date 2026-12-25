import test from 'node:test';
import assert from 'node:assert/strict';
import { cabeNoContrato, valorNoDia, vencimentos } from '../src/services/cobrancasService.js';
import { comRegras } from '../src/services/keduMatriculaService.js';
import { valorPago } from '../src/services/comprovantesService.js';
import { chaveDaSerie, deCobranca, nivelDaSerie, nomeAceito, paraContrato, paraParcelas, turnoDaKedu } from '../src/integracoes/kedu/conversor.js';
test('12 parcelas de janeiro a dezembro no dia escolhido', () => { const v = vencimentos(2027, 10, 12, '2026-12-24'); assert.equal(v[0], '2027-01-10'); assert.equal(v[11], '2027-12-10'); assert.equal(v.length, 12); });
test('dia 31 respeita o fim do mês', () => { const v = vencimentos(2027, 31, 4, '2026-12-24'); assert.deepEqual(v, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']); });
test('vencimento passado vai para daqui a 3 dias', () => { const v = vencimentos(2027, 10, 12, '2027-01-20'); assert.equal(v[0], '2027-01-23'); assert.equal(v[1], '2027-02-10'); });
test('nome enviado à Kedu vai sem hífen nem apóstrofo e mantém acentos', () => { assert.equal(nomeAceito("  Ana-Maria D'Ávila  "), 'Ana Maria D Ávila'); assert.equal(nomeAceito('MÃE SEM E-MAIL TESTE'), 'MÃE SEM E MAIL TESTE'); });
test('desconto vale até o vencimento e, em dia sem banco, até o próximo dia útil', () => { const c = { valor: 1200, desconto: 180, vencimento: '2027-01-10' }; assert.equal(valorNoDia(c, '2027-01-10'), 1020); assert.equal(valorNoDia(c, '2027-01-11'), 1020); assert.equal(valorNoDia(c, '2027-01-12'), 1200); });
test('parcela sem desconto vale sempre o mesmo e não envia desconto à Kedu', () => { assert.equal(valorNoDia({ valor: 1000, desconto: 0, vencimento: '2027-01-10' }, '2027-03-01'), 1000); assert.equal('discount' in paraParcelas([{ numero: 1, vencimento: '2027-01-10', valor: 1000, desconto: 0 }])[0], false); });
test('desconto vai à Kedu com data limite no vencimento', () => { const [p] = paraParcelas([{ numero: 1, vencimento: '2027-01-10', valor: 1200, desconto: 180 }]); assert.deepEqual([p.value, p.discount, p.discountUntil], [1200, 180, p.dueDate]); });
test('contrato da Kedu aceita a 1ª data ajustada, mas não mês vencido empurrado', () => {
  assert.equal(cabeNoContrato(vencimentos(2027, 10, 12, '2026-12-24'), 10), true);
  assert.equal(cabeNoContrato(vencimentos(2027, 10, 12, '2027-01-09'), 10), true); // vira 12/01
  assert.equal(cabeNoContrato(vencimentos(2027, 31, 4, '2026-12-24'), 31), true);
  assert.equal(cabeNoContrato(vencimentos(2027, 10, 12, '2027-01-30'), 10), false); // janeiro cairia em fevereiro
  assert.equal(cabeNoContrato(vencimentos(2027, 10, 12, '2027-04-20'), 10), false);
});
test('contrato leva valor integral, desconto até o vencimento e as datas', () => {
  const c = paraContrato({ matricula: 1, responsavel: 2, dependente: 3, termos: { valor: 1200, desconto: 180, dia: 10, vencimentos: vencimentos(2027, 10, 12, '2027-01-09') } });
  assert.deepEqual([c.installmentValue, c.totalInstallmentValue, c.punctualityDiscount, c.useDueDateAsDiscountLimitDate, c.installmentsMaturity, c.remainingInstallmentsMaturity, c.startDateInstallment, c.sendEmail, 'id' in c], [1200, 14400, 180, true, 12, 10, '2027-01-12T03:00:00.000Z', false, false]);
});
test('séries e turnos são reconhecidos mesmo escritos de outro jeito', () => {
  assert.equal(nivelDaSerie('6º ANO'), 'FUNDAMENTAL_II'); assert.equal(nivelDaSerie('1ª SÉRIE'), 'MEDIO'); assert.equal(nivelDaSerie('MATERNAL II'), 'INFANTIL');
  assert.equal(chaveDaSerie('6º ANO', 'FUNDAMENTAL_II'), chaveDaSerie('6º Ano - Fundamental II', 'FUNDAMENTAL_II')); assert.notEqual(chaveDaSerie('MATERNAL I', 'INFANTIL'), chaveDaSerie('MATERNAL II', 'INFANTIL'));
  assert.deepEqual(['Matutino', 'Vespertino', 'Integral', ''].map(turnoDaKedu), ['MANHA', 'TARDE', 'INTEGRAL', 'UNDEFINED']);
});
test('desconto do contrato é lido como desconto de pontualidade', () => {
  assert.equal(deCobranca({ value: 1200, punctualDiscounts: [{ value: 180, isPercentage: false }] }).desconto, 180);
  assert.equal(deCobranca({ value: 1200, punctualDiscounts: [{ value: 15, isPercentage: true }] }).desconto, 180);
  assert.equal(deCobranca({ value: 1200, discount: 180, punctualDiscounts: [{ value: 180, isPercentage: false }] }).desconto, 180);
});
test('mais de 12 parcelas, passando do ano, também cabem no contrato', () => { assert.equal(cabeNoContrato(vencimentos(2027, 10, 13, '2026-12-24'), 10), true); assert.equal(cabeNoContrato(vencimentos(2027, 31, 14, '2026-12-24'), 31), true); });
test('comprovante segue a regra do desconto, e a Kedu manda quando confirma', () => { const x = { integral: 1200, desconto: 180, vencimento: '2027-01-10', data: '2027-01-11', status_cobranca: 'PENDING', valor_pago: null }; assert.equal(valorPago(x), 1020); assert.equal(valorPago({ ...x, data: '2027-01-12' }), 1200); assert.equal(valorPago({ ...x, status_cobranca: 'PAID', valor_pago: '1255.50' }), 1255.5); });
test('dias e quantidades liberados na Kedu são respeitados', () => {
  const t = (base, dia = 10, n = 12) => { const v = vencimentos(2027, dia, n, base); return { dia, vencimentos: v, cabe: cabeNoContrato(v, dia) }; };
  const r = { dias: [5, 10, 15, 20], quantidades: [] };
  assert.equal(comRegras(t('2026-12-25'), r).vencimentos[0], '2027-01-10');
  assert.equal(comRegras(t('2027-01-09'), r).vencimentos[0], '2027-01-15'); // 12/01 não é liberado
  assert.equal(comRegras(t('2027-01-20'), r).cabe, false); // não sobra dia liberado em janeiro
  assert.match(comRegras(t('2026-12-25', 7), r).motivo, /dia 7.*5, 10, 15, 20/); assert.match(comRegras(t('2026-12-25'), { dias: [], quantidades: [6, 10] }).motivo, /12 parcelas.*6, 10/);
  assert.equal(comRegras(t('2027-01-09'), { dias: [], quantidades: [] }).vencimentos[0], '2027-01-12'); // Kedu não informou: segue como estava
});
