// Matrícula, contrato e turma na Kedu. Cada função é uma chamada da documentação (docs.kedutech.com.br).
import { config } from '../../config.js';
import { executar } from './cliente.js';
import { paraContrato, turnoDaKedu } from './conversor.js';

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
export const codigoDoResponsavel = (ref) => codigo('financialOwners', ref);
export const codigoDoDependente = (ref) => codigo('dependents', ref);

const consultar = async (w) => ((await executar('query($w: EnrollmentFilterInput) { enrollments(take: 20, where: $w) { items { id registry status targetYear dependentId contracts { id deleted isGuaranteed paymentPlan { refId } } } } }', { w })).enrollments?.items || [])
  .map((m) => ({ id: m.id, registro: m.registry, ano: m.targetYear, dependente: m.dependentId, cancelada: m.status === 'CANCELLED', contratos: vivos(m.contracts).map((c) => ({ id: c.id, garantido: c.isGuaranteed, planoRef: c.paymentPlan?.refId || null })) }));
export const matriculaPorCodigo = async (id) => (await consultar({ id: { eq: id } }))[0] || null;
/** Matrícula ainda valendo com este número, ano e aluno: evita criar em dobro quando a resposta se perde. */
export const acharMatricula = async ({ registro, ano, dependente }) => (await consultar({ registry: { eq: registro } })).find((m) => !m.cancelada && m.ano === ano && m.dependente === dependente) || null;

export async function incluirMatricula({ registro, ano, dependente, responsavel, estrutura, turno, rematricula }) {
  const d = await executar('mutation($d: AddEnrollmentDataInput!) { addEnrollment(data: $d) { id } }', { d: {
    dependentId: dependente, financialOwnerId: responsavel, registry: registro, targetYear: ano, reenrollment: !!rematricula, shift: turnoDaKedu(turno),
    academicYearId: estrutura.ano, academicLevelId: estrutura.nivel, academicSerieId: estrutura.serie, ...(config.kedu.centroCustoId ? { costCenterId: config.kedu.centroCustoId } : {}),
  } });
  return d.addEnrollment.id;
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
