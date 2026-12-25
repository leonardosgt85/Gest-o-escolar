// Operações da Kedu usadas pelo sistema. Cada função é uma chamada da documentação (docs.kedutech.com.br).
import { config } from '../../config.js';
import { executar } from './cliente.js';
import { dePlano, paraBaixa, paraDependente, paraParcelas, paraResponsavel } from './conversor.js';

const PLANO = 'refId billings { id refId value discount dueDate billingStatus amountPaid paymentDate paymentType digitableLine pixCode firstBillingId isManualPayment isGuaranteed punctualDiscounts { value isPercentage } boletos { id pixCode digitableLine dueDate status deleted } }';
const daEscola = () => ({ companyId: { eq: config.kedu.empresaId }, deleted: { eq: false } });

/* ---------- cadastros ---------- */
export async function acharResponsavel(cpf) {
  const d = await executar('query($w: FinancialOwnerFilterInput) { financialOwners(take: 1, where: $w) { items { refId } } }', { w: { cpf: { eq: cpf }, ...daEscola() } });
  return d.financialOwners?.items?.[0]?.refId || null;
}
export async function incluirResponsavel(pessoa) {
  const d = await executar('mutation($d: AddFinancialOwnerDataInput!) { addFinancialOwner(data: $d) { id } }', { d: { ...paraResponsavel(pessoa), companyId: config.kedu.empresaId } });
  return d.addFinancialOwner.id;
}
/** Aluno já cadastrado para este responsável: evita criar em dobro quando a resposta se perde ou a escola o cadastrou no portal. */
export async function acharDependente(nome, responsavelRef) {
  const d = await executar('query($w: DependentFilterInput) { dependents(take: 20, where: $w) { items { refId financialOwners { refId } } } }', { w: { name: { eq: nome }, ...daEscola() } });
  return (d.dependents?.items || []).find((x) => (x.financialOwners || []).some((r) => r.refId === responsavelRef))?.refId || null;
}
export async function incluirDependente(aluno, responsavelRef) {
  const d = await executar('mutation($d: AddDependentDataInput!) { addDependent(data: $d) { id } }', { d: { ...paraDependente(aluno, responsavelRef), companyId: config.kedu.empresaId } });
  return d.addDependent.id;
}
/** Acrescenta o responsável ao aluno, sem tirar os que já estão lá. Os campos que não são enviados não mudam. */
export async function ligarResponsavel(dependenteRef, responsavelRef) {
  const d = await executar('query($r: UUID!) { dependents(take: 1, where: { refId: { eq: $r } }) { items { name financialOwners { refId } } } }', { r: dependenteRef });
  const aluno = d.dependents?.items?.[0];
  const atuais = (aluno?.financialOwners || []).map((x) => x.refId);
  if (!aluno || atuais.includes(responsavelRef)) return;
  await executar('mutation($d: UpdateDependentDataInput!) { updateDependent(data: $d) }', { d: { refId: dependenteRef, name: aluno.name, financialOwnerRefIds: [...atuais, responsavelRef] } });
}
export const renomearDependente = (ref, nome) => executar('mutation($d: UpdateDependentDataInput!) { updateDependent(data: $d) }', { d: { refId: ref, name: nome } });
/** Manda o cadastro inteiro: campo que falta não é apagado aqui nem lá por engano. */
export const atualizarResponsavel = (ref, pessoa) => executar('mutation($d: UpdateFinancialOwnerDataInput!) { updateFinancialOwner(data: $d) }', { d: { ...paraResponsavel(pessoa), refId: ref, companyId: config.kedu.empresaId } });

/* ---------- plano de pagamento ---------- */
const consultarPlano = async (w) => dePlano((await executar(`query($w: PaymentPlanFilterInput) { paymentPlans(take: 1, where: $w) { items { ${PLANO} } } }`, { w })).paymentPlans?.items?.[0]);
export const planoPorRef = (ref) => consultarPlano({ refId: { eq: ref } });
export const planoPorIdentificador = (identificador) => consultarPlano({ description: { eq: identificador }, ...daEscola() });

export async function criarPlano({ responsavelRef, dependenteRef, identificador, parcelas }) {
  const { empresaId, integracaoId, centroCustoId } = config.kedu;
  const d = await executar('mutation($d: AddPaymentPlanDataInput!) { addPaymentPlan(data: $d) { id } }', { d: {
    companyId: empresaId, financialIntegrationId: integracaoId, ...(centroCustoId ? { costCenterId: centroCustoId } : {}), paymentPlanType: 'MONTHLY',
    financialOwnerRefId: responsavelRef, dependentRefId: dependenteRef, description: identificador, parcelQuantity: parcelas.length, billings: paraParcelas(parcelas),
  } });
  return d.addPaymentPlan.id;
}
/** Devolve quantas parcelas havia e quantas a Kedu não conseguiu cancelar nem agendar. */
export async function cancelarPlano(ref, motivo) {
  const d = await executar('mutation($d: CancelPaymentPlanDataInput!) { cancelPaymentPlan(data: $d) { canceled scheduled } }', { d: { refId: ref, cancellationReason: 'REGISTRY_CANCELLATION', cancellationDescription: motivo, scheduleCancellationIfNotRegistered: true } });
  return { total: d.cancelPaymentPlan.length, falhas: d.cancelPaymentPlan.filter((x) => !x.canceled && !x.scheduled).length };
}

/* ---------- cobrança ---------- */
/** Só `true` vale como baixa feita. */
export const baixaManual = async (dados) => (await executar('mutation($d: ManualPaymentDataInput!) { manualPayment(data: $d) }', { d: paraBaixa(dados) })).manualPayment === true;
export const desfazerBaixa = async (ref, nota) => (await executar('mutation($d: UndoManualPaymentDataInput!) { undoManualPayment(data: $d) }', { d: { refId: ref, notes: nota } })).undoManualPayment === true;
/** Valor da cobrança com juros, multa e descontos na data informada. */
export const valorAtualizado = async (ref, data) => Number((await executar('query($d: GetBillingDataInput!, $r: DateTime) { billing(data: $d) { updatedValue(referenceDate: $r) } }', { d: { refId: ref }, r: `${data}T03:00:00.000Z` })).billing?.updatedValue);
/** Parcelas vencidas e não pagas de um responsável, de todos os alunos dele. */
export async function vencidasDoResponsavel(cpf, hoje) {
  const d = await executar('query($w: BillingFilterInput, $o: [BillingSortInput!]) { billings(take: 50, where: $w, order: $o) { items { refId value dueDate paymentPlan { dependent { name } } } } }', {
    w: { financialOwner: { cpf: { eq: cpf } }, paymentPlan: { companyId: { eq: config.kedu.empresaId } }, deleted: { eq: false }, billingStatus: { in: ['PENDING', 'OVERDUE', 'EXPIRED'] }, dueDate: { lt: `${hoje}T03:00:00.000Z` } }, o: [{ dueDate: 'ASC' }],
  });
  return (d.billings?.items || []).map((b) => ({ ref: b.refId, valor: Number(b.value), vencimento: String(b.dueDate).slice(0, 10), aluno: b.paymentPlan?.dependent?.name || null }));
}
export const enderecoBoleto = async (ref) => (await executar('query($d: GetBillingDataInput!) { billingDocumentUrl(data: $d) }', { d: { refId: ref } })).billingDocumentUrl;

/* ---------- cartão (link de pagamento) ---------- */
// A Kedu responde só true/false ao criar: o endereço vem da consulta dos links da cobrança.
export async function linksDaCobranca(codigo) {
  const d = await executar('query($b: Int!) { paymentLinksByBilling(billingId: $b, take: 10, order: [{ id: DESC }]) { items { refId url paymentStatus deleted expirationDate } } }', { b: codigo });
  return (d.paymentLinksByBilling?.items || []).filter((l) => !l.deleted).map((l) => ({ ref: l.refId, url: l.url, aberto: l.paymentStatus === 'WAITING', expira: l.expirationDate }));
}
export async function criarLinkCartao({ codigo, expira }) {
  const d = await executar('mutation($d: AddPaymentLinkDataInput!) { addPaymentLink(data: $d) }', { d: { billingIds: [codigo], maxParcels: 1, linkExpiration: expira } });
  return d.addPaymentLink === true;
}
export const cancelarLinkCartao = async (ref, motivo) => { await executar('mutation($d: CancelPaymentLinkDataInput!) { cancelPaymentLink(data: $d) }', { d: { refId: ref, cancellationDescription: motivo } }); };

/* ---------- conferência da conexão (somente leitura) ---------- */
export const listarEscolas = async () => (await executar('query { companies(take: 20) { totalCount items { id name } } }')).companies;
export const listarIntegracoes = async () => (await executar('query { financialIntegrations(take: 20) { totalCount items { id description chargeMethodType environmentType } } }')).financialIntegrations;
export const listarCentrosDeCusto = async () => (await executar('query { costCenters(take: 50) { totalCount items { id name companyId garantivel } } }')).costCenters;
/** Diagnóstico do Pix: a integração tem chave cadastrada? As últimas cobranças vieram com código? */
export const chavesPix = async () => (await executar('query { financialIntegrations(take: 20) { items { id pixCode } } }')).financialIntegrations;
export const ultimasCobrancas = async () => (await executar('query($w: BillingFilterInput, $o: [BillingSortInput!]) { billings(take: 3, where: $w, order: $o) { items { id billingStatus pixCode boletos { pixCode } } } }', { w: { paymentPlan: { companyId: { eq: config.kedu.empresaId } } }, o: [{ id: 'DESC' }] })).billings;
let regras = null; // muda raramente: guarda por alguns minutos
/** Dias de vencimento e números de parcelas que a escola tem liberados na Kedu. Lista vazia: a Kedu não informou. */
export async function regrasDoContrato() {
  if (regras && Date.now() - regras.em < 10 * 60_000) return regras;
  const c = (await executar('query($e: Int!) { companies(take: 1, where: { id: { eq: $e } }) { items { id contractInstallmentMaturityOptions contractInstallmentQuantityOptions } } }', { e: config.kedu.empresaId })).companies?.items?.[0];
  regras = { em: Date.now(), dias: [...(c?.contractInstallmentMaturityOptions || [])].sort((a, b) => a - b), quantidades: [...(c?.contractInstallmentQuantityOptions || [])].sort((a, b) => a - b) };
  return regras;
}
/** Juros, multa e cartão são definidos na escola, dentro da Kedu. */
export const regrasDaEscola = async () => (await executar('query { companies(take: 20) { items { id interestValue fineValue paymentLink { maxParcels maxExpirationDays tax chargeMethodTypes } } } }')).companies;

let cartaoVisto = null; // muda raramente: guarda por alguns minutos
/** A escola tem o link de cartão habilitado na Kedu? Sem isso, o botão só daria erro. Se a Kedu não responder logo, vale o último resultado. */
export async function cartaoLiberado() {
  if (!config.kedu.cartao) return false;
  if (cartaoVisto && Date.now() - cartaoVisto.em < 10 * 60_000) return cartaoVisto.sim;
  const consulta = regrasDaEscola().then((r) => { cartaoVisto = { em: Date.now(), sim: !!r?.items?.find((c) => c.id === config.kedu.empresaId)?.paymentLink?.chargeMethodTypes?.length }; return cartaoVisto.sim; }).catch(() => cartaoVisto?.sim ?? false);
  return Promise.race([consulta, new Promise((ok) => { setTimeout(() => ok(cartaoVisto?.sim ?? false), 3000).unref(); })]);
}

const VALE_TETO_MS = 5 * 60_000; let tetoVisto = null; // curto: a Kedu pode aumentar o limite a qualquer momento
/** Valor máximo de um boleto da escola na Kedu. Nulo: sem limite ou a Kedu não informou. Se ela não responder logo, vale o último resultado. */
export async function tetoDaParcela({ agora = false } = {}) {
  if (!agora && tetoVisto && Date.now() - tetoVisto.em < VALE_TETO_MS) return tetoVisto.valor;
  const consulta = executar('query($e: Int!) { companies(take: 1, where: { id: { eq: $e } }) { items { id maxBillingAmount } } }', { e: config.kedu.empresaId })
    .then((d) => { tetoVisto = { em: Date.now(), valor: Number(d.companies?.items?.[0]?.maxBillingAmount) || null }; return tetoVisto.valor; }).catch(() => tetoVisto?.valor ?? null);
  return Promise.race([consulta, new Promise((ok) => { setTimeout(() => ok(tetoVisto?.valor ?? null), 3000).unref(); })]);
}

/* ---------- avisos (webhook v2) ---------- */
const EVENTOS = ['BILLING_STATUS_CHANGED', 'BILLING_PAYMENT', 'BILLING_MANUAL_PAYMENT', 'BILLING_UNDO_MANUAL_PAYMENT', 'BILLING_REFUND', 'BILLING_CANCEL', 'BILLING_REISSUE', 'BILLING_UPDATE', 'BILLING_UNDER_NEGOTIATION', 'BILLING_NEGOTIATION_COMPLETED', 'BILLING_UNDO_AGREEMENT', 'PAYMENT_LINK_PAID'];
export const avisosCadastrados = async () => ((await executar('query { webHooksV2(take: 50) { items { url active deleted eventTypes } } }')).webHooksV2?.items || []).filter((x) => !x.deleted).map((x) => ({ url: x.url, ativo: x.active, eventos: x.eventTypes }));
export const cadastrarAviso = async (url) => (await executar('mutation($d: AddWebHookV2DataInput!) { addWebHookV2(data: $d) }', { d: { url, environmentType: config.kedu.ambiente === 'producao' ? 'PRODUCTION' : 'STAGING', eventTypes: EVENTOS, authType: 'BEARER_TOKEN', authValue: config.kedu.avisoToken } })).addWebHookV2 === true;
/** Avisos que a Kedu tentou enviar e não conseguiu, do mais antigo para o mais novo. */
export async function avisosNaoEntregues(desde) {
  const d = await executar('query($w: WebHookEventV2FilterInput, $o: [WebHookEventV2SortInput!]) { webHookEventsV2(take: 50, where: $w, order: $o) { items { id type objectId body } } }', { w: { companyId: { eq: config.kedu.empresaId }, success: { eq: false }, executionDate: { gte: desde } }, o: [{ id: 'DESC' }] });
  return (d.webHookEventsV2?.items || []).reverse().map((x) => { let corpo = {}; try { corpo = JSON.parse(x.body); } catch { /* fica só o código do objeto */ } return { id: x.id, tipo: x.type, corpo: { objectId: x.objectId, corpo } }; });
}
