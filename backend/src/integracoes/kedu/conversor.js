// Tradução entre os dados do sistema e os da Kedu. Sem acesso a banco nem à rede.
import { soDigitos } from '../../util.js';
import { chaveTxt, etapaChave } from '../../services/series.js';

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

// O desconto vai à parte, com data limite no vencimento: quem atrasa deve o valor integral.
export const paraParcelas = (parcelas) => parcelas.map((p) => ({
  dueDate: meiaNoiteBrasilia(p.vencimento), value: p.valor, ...(p.desconto > 0 ? { discount: p.desconto, discountUntil: meiaNoiteBrasilia(p.vencimento) } : {}), description: `Parcela ${p.numero}/${parcelas.length}`,
}));

export const paraBaixa = ({ ref, valor, desconto, data, forma, nota }) => ({
  refId: ref, paidValue: valor, ...(desconto > 0 ? { discountValue: desconto } : {}), paymentDate: meiaNoiteBrasilia(data), paymentType: FORMAS_NA_ESCOLA[forma], notes: nota,
});

const soDig = (a, b) => soDigitos(a || '') === soDigitos(b || '');
const mesmo = (a, b) => chaveTxt(a) === chaveTxt(b);
/** Endereço igual, sem ligar para pontuação do CEP, acento ou maiúscula. */
export const mesmoEndereco = (p, e = {}) => soDig(p.cep, e.cep) && ['rua', 'numero', 'bairro', 'cidade', 'uf'].every((k) => mesmo(p[k], e[k]));
export const mesmoResponsavel = (p, r) => mesmo(nomeAceito(p.nome), r.nome) && mesmo(p.email, r.email) && mesmoEndereco(p, r.endereco);
export const deResponsavel = (r) => { const e = r?.address || {}; return r ? { id: r.id, ref: r.refId, nome: r.name, cpf: r.cpf, email: r.email, endereco: { cep: e.zipCode, rua: e.street, numero: e.number, bairro: e.district, cidade: e.city, uf: e.state } } : null; };

/* ---------- matrícula e contrato ---------- */
export const NIVEIS = { infantil: 'INFANTIL', fund1: 'FUNDAMENTAL_I', fund2: 'FUNDAMENTAL_II', medio: 'MEDIO' };
export const turnoDaKedu = (turno) => ({ matutino: 'MANHA', vespertino: 'TARDE', integral: 'INTEGRAL' }[chaveTxt(turno)] || 'UNDEFINED');
/** Reconhece a mesma série escrita de outro jeito ("6º ANO" = "6º Ano - Fundamental II"). No Infantil vale o nome. */
export const chaveDaSerie = (nome, nivel) => (nivel !== 'INFANTIL' && /\d+/.exec(nome || '')?.[0]) || chaveTxt(nome);
export const nivelDaSerie = (serie) => NIVEIS[etapaChave(serie)] || null;

export const paraContrato = ({ id, matricula, responsavel, dependente, termos }) => ({
  ...(id ? { id } : {}), enrollmentId: matricula, financialOwnerId: responsavel, dependentId: dependente, type: 'REGULAR', manualContract: true,
  installmentQuantity: termos.vencimentos.length, installmentValue: termos.valor, totalInstallmentValue: Math.round(termos.valor * termos.vencimentos.length * 100) / 100,
  installmentsMaturity: Number(termos.vencimentos[0].slice(8)), remainingInstallmentsMaturity: termos.dia, startDateInstallment: meiaNoiteBrasilia(termos.vencimentos[0]), lastDayInstallment: meiaNoiteBrasilia(termos.vencimentos.at(-1)),
  ...(termos.desconto > 0 ? { useDueDateAsDiscountLimitDate: true, punctualityDiscount: termos.desconto, punctualityDiscountIsPercentage: false } : { punctualityDiscount: 0, punctualityDiscountIsPercentage: false }),
  generateDigitalAcceptance: false, generateEnrollmentPaymentPlan: false, sendNotification: false, sendEmail: false,
});

// parcela avulsa traz o desconto em `discount`; a que nasce do contrato pode trazer como desconto de pontualidade
const descontoDe = (b) => (Number(b.discount) > 0 ? Number(b.discount) : Math.round((b.punctualDiscounts || []).reduce((s, x) => s + (x.isPercentage ? (Number(b.value) * Number(x.value)) / 100 : Number(x.value)), 0) * 100) / 100);

// O Pix e a linha digitável ficam no boleto; na cobrança, são campos antigos. A 2ª via é um boleto novo na mesma cobrança.
const boletoAtual = (b) => (b.boletos || []).filter((x) => !x.deleted && !['CANCELED', 'AWAITING_CANCELLATION'].includes(x.status)).sort((x, y) => x.id - y.id).at(-1);

/** Cobrança da Kedu → parcela do sistema. `origem` é a 1ª via: as 2ªs vias apontam para ela. */
export const deCobranca = (b) => { const bol = boletoAtual(b); const segunda = soData(bol?.dueDate); return {
  codigo: b.id, origem: b.firstBillingId || b.id, ref: b.refId, vencimento: soData(b.dueDate), valor: Number(b.value), desconto: descontoDe(b), garantida: b.isGuaranteed === true, status: b.billingStatus || 'PENDING',
  segunda_via: segunda && segunda > soData(b.dueDate) ? segunda : null, linha_digitavel: bol?.digitableLine || b.digitableLine, pix: bol?.pixCode || b.pixCode, valor_pago: b.amountPaid == null ? null : Number(b.amountPaid), pago_em: soData(b.paymentDate), forma: b.paymentType, manual: b.isManualPayment === true,
}; };

const dias = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
/** O pagamento que está na Kedu é a baixa deste recebimento? (a data pode vir deslocada em um dia pelo fuso) */
export const ehEstaBaixa = (via, rec) => via.manual && via.forma === FORMAS_NA_ESCOLA[rec.forma] && Math.round(via.valor_pago * 100) === Math.round(Number(rec.valor) * 100) && !!via.pago_em && dias(via.pago_em, rec.data) <= 1;
/** Apoio para quando o status diz que pode, mas a Kedu ainda recusa por falta de registro. */
export const faltaRegistro = (mensagem) => /n[ãa]o\s+(foi\s+)?registrad/i.test(mensagem || '');

export const dePlano = (p) => (p ? { ref: p.refId, cobrancas: (p.billings || []).map(deCobranca) } : null);

/** Aviso (webhook) → cobranças que ele pode citar. Olha o aviso inteiro, porque o formato muda entre as versões da Kedu. Nada além dos códigos é usado. */
export function deAviso(corpo) {
  const refs = new Set(); const codigos = new Set(); let tipo = null;
  const ver = (x, chave = '', nivel = 0) => {
    if (x == null || nivel > 6 || refs.size + codigos.size > 60) return;
    if (typeof x === 'object') { for (const [k, v] of Object.entries(x)) ver(v, Array.isArray(x) ? chave : k, nivel + 1); return; }
    const t = String(x).trim();
    if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(t) && !/^[0-]+$/.test(t)) refs.add(t.toLowerCase());
    else if (/^(billing_?id|object_?id)$/i.test(chave) && /^\d{1,9}$/.test(t)) codigos.add(Number(t));
    else if (!tipo && /^(type|event_?type|origin_?type|event)$/i.test(chave) && /^[A-Z_]{4,60}$/.test(t)) tipo = t;
  };
  ver(corpo);
  return { refs: [...refs], codigos: [...codigos], tipo };
}
