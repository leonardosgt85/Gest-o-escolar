// Tradução entre os dados do sistema e os da Kedu. Sem acesso a banco nem à rede.
import { soDigitos } from '../../util.js';

const meiaNoiteBrasilia = (iso) => `${iso}T03:00:00.000Z`;
// A Kedu recusa hífen no nome do responsável (no do aluno aceita): sinais viram espaço só no envio; cadastro e contrato não mudam.
export const nomeAceito = (s) => String(s ?? '').normalize('NFC').replace(/[^\p{L}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
const soData = (v) => (v ? String(v).slice(0, 10) : null);

export const FORMAS_NA_ESCOLA = { dinheiro: 'DINHEIRO', pix_escola: 'PIX_ESCOLA', maquineta_escola: 'MAQUINETA_ESCOLA' };

export const paraResponsavel = (p) => ({
  name: nomeAceito(p.nome), cpf: soDigitos(p.cpf), email: p.email, zipCode: soDigitos(p.cep), street: p.rua, number: p.numero,
  complement: p.complemento || undefined, district: p.bairro, city: p.cidade, state: p.uf, country: 'Brasil',
});

// Do aluno vai só o nome: é o que a cobrança precisa.
export const paraDependente = (aluno, responsavelRef) => ({ name: aluno.nome_completo, financialOwnerRefIds: [responsavelRef] });

export const paraParcelas = (parcelas) => parcelas.map((p) => ({
  dueDate: meiaNoiteBrasilia(p.vencimento), value: p.valor, description: `Parcela ${p.numero}/${parcelas.length}`,
}));

export const paraBaixa = ({ ref, valor, data, forma, nota }) => ({
  refId: ref, paidValue: valor, paymentDate: meiaNoiteBrasilia(data), paymentType: FORMAS_NA_ESCOLA[forma], notes: nota,
});

/** Cobrança da Kedu → parcela do sistema. `origem` é a 1ª via: as 2ªs vias apontam para ela. */
export const deCobranca = (b) => ({
  codigo: b.id, origem: b.firstBillingId || b.id, ref: b.refId, vencimento: soData(b.dueDate), valor: Number(b.value), status: b.billingStatus || 'PENDING',
  linha_digitavel: b.digitableLine, pix: b.pixCode, valor_pago: b.amountPaid == null ? null : Number(b.amountPaid), pago_em: soData(b.paymentDate), forma: b.paymentType,
});
export const dePlano = (p) => (p ? { ref: p.refId, cobrancas: (p.billings || []).map(deCobranca) } : null);

/** Aviso (webhook) → códigos das cobranças citadas. O resto do aviso não é usado: a situação é consultada na API. */
export function deAviso(corpo) {
  const b = corpo?.body || corpo || {};
  return [b.BillingRefId, b.ReissueData?.BillingRefId].filter((x) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x || '') && !/^[0-]+$/.test(x));
}
