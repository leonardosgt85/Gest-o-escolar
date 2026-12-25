// Relatórios da Kedu usados no Financeiro. Só consulta.
import { config } from '../../config.js';
import { HttpError } from '../../util.js';
import { executar } from './cliente.js';

const ESPERA = 90_000; // o relatório vem inteiro numa resposta só
const PAGINA = 50; // máximo da Kedu
const dia = (v) => (v ? String(v).slice(0, 10) : null);
const num = (v) => (v === null || v === undefined ? null : Number(v));
const inicio = (iso) => `${iso}T00:00:00.000Z`;
const fim = (iso) => `${iso}T23:59:59.000Z`;
/** Ainda podem ser pagos. Os demais: pagos, cancelados, estornados ou trocados por um acordo. */
export const EM_ABERTO = ['PENDING', 'OVERDUE', 'EXPIRED', 'PARTIALLY_PAID', 'AWAITING_REGISTRATION', 'AWAITING_GENERATION', 'UNDER_NEGOTIATION'];

const base = (b) => ({ kedu_id: b.id, ref_id: b.refId, status: b.billingStatus || 'PENDING', valor: num(b.value), pago: num(b.amountPaid), atualizado: num(b.updatedValue), vencimento: dia(b.dueDate), pago_em: dia(b.paymentDate), forma: b.paymentType || null, descricao: b.description || null });
const RELATORIO = `query($e: Int!, $s: [BillingStatus!], $de: DateTime, $ate: DateTime) { billingsReport(companyId: $e, statuses: $s, dueDateFrom: $de, dueDateTo: $ate) {
  id refId value amountPaid updatedValue dueDate paymentDate billingStatus paymentType description financialOwnerId financialOwnerName paymentPlanFinancialOwnerId paymentPlanFinancialOwnerName dependentName academicSerie currentAcademicClass } }`;
const COBRANCAS = `query($w: BillingFilterInput, $s: Int, $o: [BillingSortInput!]) { billings(take: ${PAGINA}, skip: $s, where: $w, order: $o) { totalCount items {
  id refId value amountPaid updatedValue dueDate paymentDate billingStatus paymentType description paymentPlan { financialOwner { id name } dependent { name } } } } }`;

async function doRelatorio({ de, ate, status }) {
  const d = await executar(RELATORIO, { e: config.kedu.empresaId, s: status || null, de: de ? inicio(de) : null, ate: ate ? fim(ate) : null }, null, ESPERA);
  return (d.billingsReport || []).map((b) => ({ ...base(b), responsavel_kedu: b.financialOwnerId || b.paymentPlanFinancialOwnerId || null, responsavel: b.financialOwnerName || b.paymentPlanFinancialOwnerName || null, aluno: b.dependentName || null, serie: b.academicSerie || null, turma: b.currentAcademicClass || null }));
}
/** Mesmos dados, de 50 em 50 (é como o portal da Kedu monta o relatório dele), para quando o relatório pronto não existe ou não está liberado. Vem sem série e turma. */
async function deCobrancas({ de, ate, status }) {
  const l = new Map();
  const w = { deleted: { eq: false }, paymentPlan: { companyId: { eq: config.kedu.empresaId } }, ...(status ? { billingStatus: { in: status } } : {}), dueDate: { ...(de ? { gte: inicio(de) } : {}), ...(ate ? { lte: fim(ate) } : {}) } };
  for (;;) {
    const antes = l.size;
    const d = (await executar(COBRANCAS, { w, s: antes, o: [{ id: 'ASC' }] }, null, ESPERA)).billings;
    for (const b of d?.items || []) { const r = b.paymentPlan?.financialOwner; l.set(b.id, { ...base(b), responsavel_kedu: r?.id || null, responsavel: r?.name || null, aluno: b.paymentPlan?.dependent?.name || null, serie: null, turma: null }); }
    if (l.size >= (d?.totalCount ?? 0)) return [...l.values()];
    if (l.size === antes) throw new HttpError(502, `A Kedu devolveu ${l.size} de ${d.totalCount} cobranças. Tente de novo.`); // lista incompleta daria total errado
  }
}
let semRelatorio = false; // vale até o servidor reiniciar
export async function titulos(filtro) {
  if (!semRelatorio) {
    try { return await doRelatorio(filtro); } catch (e) {
      if (e.temporario) throw e;
      semRelatorio = true;
      console.log(`Kedu: relatório de cobranças indisponível neste ambiente. Lendo cobrança por cobrança. ${e.message}`);
    }
  }
  return deCobrancas(filtro);
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** O que a Kedu repassa à escola: uma linha por tipo, com os 12 meses e o total. */
export async function repasseDoAno(ano) {
  const d = await executar(`query($d: GetRepasseGeneralReportDataInput!) { repasseGeneralReport(data: $d) { type ${MESES.join(' ')} total } }`, { d: { schoolId: config.kedu.empresaId, yearCompetence: ano } }, null, ESPERA);
  return (d.repasseGeneralReport || []).map((r) => ({ tipo: r.type, meses: MESES.map((m) => Number(r[m] || 0)), total: Number(r.total || 0) }));
}
/** Só para o script de conferência: cada caminho, separado. */
export const conferirRelatorios = { relatorio: (ano) => doRelatorio({ de: `${ano}-01-01`, ate: `${ano}-12-31` }), cobrancas: (ano) => deCobrancas({ de: `${ano}-01-01`, ate: `${ano}-12-31` }) };
