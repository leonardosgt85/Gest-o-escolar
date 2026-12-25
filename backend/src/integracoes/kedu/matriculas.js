// Matrícula, contrato e turma na Kedu. Cada função é uma chamada da documentação (docs.kedutech.com.br).
import { config } from '../../config.js';
import { executar } from './cliente.js';
import { HttpError } from '../../util.js';
import { deResponsavel, paraContrato, turnoDaKedu } from './conversor.js';

const vivos = (l) => (l || []).filter((x) => !x.deleted);

/* ---------- ano, nível, série e turma ---------- */
/** Ano letivo com tudo dentro, já sem os excluídos. Nulo se o ano não existe lá. */
export async function anoLetivo(ano) {
  const d = await executar('query($w: AcademicYearFilterInput) { academicYears(take: 1, where: $w) { items { id academicLevels { id level deleted academicSeries { id serie deleted academicClasses { id class shift deleted } } } } } }',
    { w: { companyId: { eq: config.kedu.empresaId }, year: { eq: String(ano) }, deleted: { eq: false } } });
  const a = d.academicYears?.items?.[0];
  return a ? { id: a.id, niveis: vivos(a.academicLevels).map((n) => ({ id: n.id, nivel: n.level, series: vivos(n.academicSeries).map((s) => ({ id: s.id, nome: s.serie, turmas: vivos(s.academicClasses).map((t) => ({ id: t.id, nome: t.class, turno: t.shift })) })) })) } : null;
}
export const criarAno = (ano) => executar('mutation($d: AddAcademicYearDataInput!) { addAcademicYear(data: $d) { __typename } }', { d: { companyId: config.kedu.empresaId, year: String(ano) } });
export const criarNivel = (anoId, nivel) => executar('mutation($d: AddAcademicLevelDataInput!) { addAcademicLevel(data: $d) { __typename } }', { d: { academicYearId: anoId, level: nivel } });
export const criarSerie = (nivelId, nome, { valor, quantidade }) => executar('mutation($d: AddAcademicSerieDataInput!) { addAcademicSerie(data: $d) { __typename } }', { d: {
  academicLevelId: nivelId, serie: nome, contractTotalInstallmentValue: Math.round(valor * quantidade * 100) / 100, contractInstallmentQuantity: quantidade, contractInstallmentValue: valor,
  enrollmentTotalInstallmentValue: 0, enrollmentInstallmentQuantity: 0, enrollmentInstallmentValue: 0, enrollmentTotalDiscountIsPercentage: false, enrollmentTotalDiscount: 0, enrollmentDiscount: 0,
  punctualityDiscountIsPercentage: false, punctualityDiscount: 0, withdrawalFeeIsPercentage: false, withdrawalFee: 0,
} });
export const criarTurma = (serieId, nome, turno) => executar('mutation($d: AddAcademicClassDataInput!) { addAcademicClass(data: $d) { __typename } }', { d: { academicSerieId: serieId, class: nome, ...(turnoDaKedu(turno) === 'UNDEFINED' ? {} : { shift: turnoDaKedu(turno) }) } });

/* ---------- matrícula ---------- */
const codigo = async (lista, ref) => (await executar(`query($r: UUID!) { ${lista}(take: 1, where: { refId: { eq: $r } }) { items { id } } }`, { r: ref }))[lista]?.items?.[0]?.id || null;
export const responsavelPorRef = async (ref) => deResponsavel((await executar('query($r: UUID!) { financialOwners(take: 1, where: { refId: { eq: $r } }) { items { id refId name cpf email address { zipCode street number district city state } } } }', { r: ref })).financialOwners?.items?.[0]);
export const codigoDoDependente = (ref) => codigo('dependents', ref);

const consultar = async (w) => ((await executar('query($w: EnrollmentFilterInput) { enrollments(take: 20, where: $w) { items { id registry status targetYear dependentId contracts { id deleted isGuaranteed paymentPlanScheduled paymentPlan { refId } } } } }', { w })).enrollments?.items || [])
  .map((m) => ({ id: m.id, registro: m.registry, ano: m.targetYear, dependente: m.dependentId, cancelada: m.status === 'CANCELLED', contratos: vivos(m.contracts).map((c) => ({ id: c.id, garantido: c.isGuaranteed, planoRef: c.paymentPlan?.refId || null, gerando: c.paymentPlanScheduled === true })) }));
export const matriculaPorCodigo = async (id) => (await consultar({ id: { eq: id } }))[0] || null;
/** Matrícula ainda valendo com este número, ano e aluno: evita criar em dobro quando a resposta se perde. */
export const acharMatricula = async ({ registro, ano, dependente }) => (await consultar({ registry: { eq: registro } })).find((m) => !m.cancelada && m.ano === ano && m.dependente === dependente) || null;

export const incluirMatricula = async (dados) => (await executar('mutation($d: AddEnrollmentDataInput!) { addEnrollment(data: $d) { id } }', { d: dadosDaMatricula(dados) })).addEnrollment.id;
const dadosDaMatricula = ({ registro, ano, dependente, responsavel, estrutura, turno, rematricula, isento }) => ({
  dependentId: dependente, financialOwnerId: responsavel, registry: registro, targetYear: ano, reenrollment: !!rematricula, ...(isento ? { isExempt: true } : {}), shift: turnoDaKedu(turno),
  academicYearId: estrutura.ano, academicLevelId: estrutura.nivel, academicSerieId: estrutura.serie, ...(config.kedu.centroCustoId ? { costCenterId: config.kedu.centroCustoId } : {}),
});
export const atualizarMatricula = (id, dados) => executar('mutation($d: UpdateEnrollmentDataInput!) { updateEnrollment(data: $d) }', { d: { id, ...dadosDaMatricula(dados) } });
const COMPLETA = `id registry status shift targetYear dependentId financialOwnerId dependent { refId name } financialOwner { id refId name cpf email address { zipCode street number district city state } }
  academicSerie { serie } academicLevel { level } academicClass { class } contracts { id deleted }`;
const deMatricula = (m) => ({
  id: m.id, ano: m.targetYear, registro: m.registry, cancelada: m.status === 'CANCELLED', aluno: m.dependent?.name || '', dependente: m.dependentId, dependenteRef: m.dependent?.refId, serie: m.academicSerie?.serie || null, nivel: m.academicLevel?.level || null, turno: m.shift || 'UNDEFINED', turma: m.academicClass?.class || null,
  contrato: vivos(m.contracts).at(-1)?.id || null, responsavel: deResponsavel(m.financialOwner),
});
const PAGINA = 50; // limite comum do servidor da Kedu: pedir mais pode ser recusado
/** Todas as matrículas do ano nesta escola, com o que a comparação precisa. */
export async function matriculasDoAno(ano) {
  const l = new Map();
  for (;;) {
    const antes = l.size;
    const d = (await executar(`query($w: EnrollmentFilterInput, $s: Int, $o: [EnrollmentSortInput!]) { enrollments(take: ${PAGINA}, skip: $s, where: $w, order: $o) { totalCount items { ${COMPLETA} } } }`,
      { w: { targetYear: { eq: ano }, deleted: { eq: false }, dependent: { companyId: { eq: config.kedu.empresaId } } }, s: antes, o: [{ id: 'ASC' }] })).enrollments;
    for (const m of d?.items || []) l.set(m.id, deMatricula(m));
    if (l.size >= (d?.totalCount ?? 0)) break;
    if (l.size === antes) throw new HttpError(502, `A Kedu devolveu ${l.size} de ${d.totalCount} matrículas de ${ano}. Tente de novo.`); // lista incompleta apontaria falta de quem está lá
  }
  return [...l.values()];
}
export async function matriculaCompleta(id) {
  const m = (await executar(`query($w: EnrollmentFilterInput) { enrollments(take: 1, where: $w) { items { ${COMPLETA} } } }`, { w: { id: { eq: id } } })).enrollments?.items?.[0];
  return m ? deMatricula(m) : null;
}
export const cancelarMatricula = async (id, motivo) => (await executar('mutation($id: Int!, $m: String!) { cancelEnrollment(enrollmentId: $id, reasonForCancel: $m) }', { id, m: motivo })).cancelEnrollment === true;

/* ---------- contrato ---------- */
/** Inclui o contrato já assinado ou, com `id`, atualiza os valores. Não pede outra assinatura nem avisa a família. */
export async function gravarContrato(dados, pdf) {
  const d = await executar('mutation($d: UpsertContractDataInput!) { upsertContract(data: $d) }', { d: { ...paraContrato(dados), companyId: config.kedu.empresaId, manualContractFile: null } }, { campo: 'variables.d.manualContractFile', nome: pdf.nome, conteudo: pdf.conteudo });
  return d.upsertContract === true;
}
export const gerarParcelasDoContrato = async (id) => (await executar('mutation($c: Int!) { createContractPaymentPlan(contractId: $c) }', { c: id })).createContractPaymentPlan === true;
/** Documento que a Kedu valida para liberar o repasse. */
export async function enviarDocumento({ responsavel, dependente, matricula, ano }, pdf) {
  const d = await executar('mutation($d: AddFinancialOwnerContractDocumentUploadInput!) { addFinancialOwnerContractDocumentUpload(data: $d) }', { d: { financialOwnerId: responsavel, dependentId: dependente, enrollmentId: matricula, year: String(ano), targetYear: ano, file: null } }, { campo: 'variables.d.file', nome: pdf.nome, conteudo: pdf.conteudo });
  return d.addFinancialOwnerContractDocumentUpload === true;
}
export async function situacaoDoDocumento(matricula) {
  const d = await executar('query($m: Int!) { financialOwnerDocumentFiles(take: 20, where: { enrollmentId: { eq: $m }, deleted: { eq: false } }) { items { id status deniedReason } } }', { m: matricula });
  const u = (d.financialOwnerDocumentFiles?.items || []).sort((a, b) => a.id - b.id).at(-1);
  return u ? { situacao: u.status, motivo: u.deniedReason || null } : null;
}

/* ---------- turma ---------- */
export const informarTurma = async ({ dependente, registro, turma }) => (await executar('mutation($d: AddClassAssignmentDataInput!) { addClassAssignment(data: $d) }', { d: { dependentId: dependente, registry: registro, academicClassId: turma } })).addClassAssignment === true;
export const trocarTurma = async ({ dependente, matricula, turma }) => (await executar('mutation($d: UpdateClassAssignmentDataInput!) { updateClassAssignment(data: $d) }', { d: { dependentId: dependente, enrollmentId: matricula, academicClassId: turma } })).updateClassAssignment === true;
