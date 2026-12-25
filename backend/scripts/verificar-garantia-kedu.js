// Verifica se a Kedu gera parcelas GARANTIDAS a partir de um contrato assinado. Só roda no sandbox, com família fictícia.
// Não usa o banco do sistema nem altera nada nele. Uso, na pasta backend:
//   node scripts/verificar-garantia-kedu.js              cria matrícula, contrato e parcelas e confere tudo
//   node scripts/verificar-garantia-kedu.js --cancelar   cancela no sandbox o que este script criou
import { config } from '../src/config.js';
import { executar } from '../src/integracoes/kedu/cliente.js';
import * as kedu from '../src/integracoes/kedu/index.js';

const ANO = 2027;
const MARCA = 'VG-'; // começo do nº de matrícula: é por ele que o --cancelar acha o que foi criado aqui
const INTEGRAL = 1200;
const DESCONTO = 180; // 15%, válido até o vencimento
let DIA = 10; let QTD = 12; // trocados pelo que a escola aceita na Kedu
const dois = (n) => String(n).padStart(2, '0');
let VENCIMENTOS = [];
const meiaNoite = (iso) => `${iso}T03:00:00.000Z`;
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const RESPONSAVEL = { nome: 'Responsavel Ficticio da Verificacao', cpf: '52998224725', email: 'verificacao@teste.invalid', cep: '78000000', rua: 'Rua Fictícia', numero: '100', bairro: 'Centro', cidade: 'Cuiabá', uf: 'MT' };

if (new URL(config.kedu.url).hostname !== 'sandbox-api.kedutech.com.br' || kedu.ambiente() !== 'sandbox') {
  console.log('Este script só roda no sandbox da Kedu. Nada foi feito.');
  process.exit(1);
}
if (!kedu.pronta()) {
  console.log('Faltam KEDU_EMAIL, KEDU_SENHA, KEDU_EMPRESA_ID ou KEDU_INTEGRACAO_ID no backend/.env. Nada foi feito.');
  process.exit(1);
}
const { empresaId, integracaoId, centroCustoId } = config.kedu;

/* ---------- apoio ---------- */
async function passo(nome, fn) {
  try {
    const r = await fn();
    console.log(`OK      ${nome}${typeof r?.info === 'string' ? `: ${r.info}` : ''}`);
    return r;
  } catch (e) {
    console.log(`FALHOU  ${nome}\n        ${e.message}`);
    throw Object.assign(e, { mostrado: true });
  }
}
async function semParar(nome, fn) { try { return await passo(nome, fn); } catch { return null; } }
const exige = (valor, msg) => { if (!valor) throw new Error(msg); return valor; };

/** Envio de arquivo pelo padrão GraphQL multipart: o PDF vai fora do JSON. */
async function executarComArquivo(query, data, campo, pdf) {
  const form = new FormData();
  form.append('operations', JSON.stringify({ query, variables: { d: { ...data, [campo]: null } } }));
  form.append('map', JSON.stringify({ 0: [`variables.d.${campo}`] }));
  form.append('0', new Blob([pdf], { type: 'application/pdf' }), 'contrato-ficticio.pdf');
  const token = await kedu.entrar();
  const res = await fetch(config.kedu.url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'GraphQL-Preflight': '1' }, body: form, signal: AbortSignal.timeout(60_000) });
  const json = await res.json().catch(() => ({}));
  if (json.errors?.length || !json.data) throw new Error(`A Kedu recusou o envio: ${json.errors?.map((e) => e.message).join(' | ') || `erro ${res.status}`}`);
  return json.data;
}

/** PDF de uma página, só com texto, para não depender de nenhum arquivo. */
function pdfFicticio(linhas) {
  const texto = linhas.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join('\n');
  const conteudo = `BT /F1 12 Tf 60 780 Td 18 TL\n${texto}\nET`;
  const objetos = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let s = '%PDF-1.4\n';
  const inicio = objetos.map((o, i) => { const p = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = s.length;
  s += `xref\n0 6\n0000000000 65535 f \n${inicio.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(s, 'latin1');
}

/* ---------- consultas ---------- */
const idPorRef = async (lista, ref) => (await executar(`query($r: UUID!) { ${lista}(take: 1, where: { refId: { eq: $r } }) { items { id } } }`, { r: ref }))[lista]?.items?.[0]?.id;
async function anoLetivo() {
  const d = await executar('query($w: AcademicYearFilterInput) { academicYears(take: 1, where: $w) { items { id academicLevels { id level deleted academicSeries { id serie deleted academicClasses { id class shift deleted } } } } } }',
    { w: { companyId: { eq: empresaId }, year: { eq: String(ANO) }, deleted: { eq: false } } });
  return d.academicYears?.items?.[0] || null;
}
const vivos = (l) => (l || []).filter((x) => !x.deleted);
const matriculas = async (w) => (await executar(`query($w: EnrollmentFilterInput) { enrollments(take: 50, where: $w) { items { id registry status shift academicClassId contracts { id refId deleted isGuaranteed paymentPlanScheduled paymentPlan { refId } } } } }`, { w })).enrollments?.items || [];
const matriculaPorId = async (id) => (await matriculas({ id: { eq: id } }))[0];
const parcelasDoPlano = async (ref) => (await executar(`query($r: UUID!) { paymentPlans(take: 1, where: { refId: { eq: $r } }) { items { billings { id refId value discount dueDate billingStatus isGuaranteed financialIntegrationId digitableLine pixCode punctualDiscounts { value isPercentage } boletos { id pixCode digitableLine dueDate status deleted } paymentPlan { costCenter { id name garantivel } } } } } }`, { r: ref })).paymentPlans?.items?.[0]?.billings || [];

/* ---------- cancelar ---------- */
async function cancelar() {
  const l = (await passo('Procurar matrículas desta verificação', async () => {
    const itens = (await matriculas({ registry: { startsWith: MARCA } })).filter((m) => m.registry.startsWith(MARCA) && m.status !== 'CANCELLED');
    return { itens, info: `${itens.length} encontrada(s)` };
  })).itens;
  let falhas = 0;
  for (const m of l) {
    for (const c of m.contracts.filter((x) => x.paymentPlan)) {
      const r = await semParar(`${m.registry}: cancelar parcelas`, async () => {
        const x = await kedu.cancelarPlano(c.paymentPlan.refId, 'Verificação concluída');
        if (x.falhas) throw new Error(`${x.falhas} de ${x.total} parcelas não foram canceladas. Tente de novo mais tarde.`);
        return { info: `${x.total} parcela(s)` };
      });
      if (!r) falhas += 1;
    }
    const r = await semParar(`${m.registry}: cancelar matrícula`, async () => {
      const d = await executar('mutation($id: Int!, $m: String!) { cancelEnrollment(enrollmentId: $id, reasonForCancel: $m) }', { id: m.id, m: 'Verificação concluída' });
      exige(d.cancelEnrollment, 'A Kedu respondeu que não cancelou.');
      return {};
    });
    if (!r) falhas += 1;
  }
  console.log(falhas ? `\n${falhas} item(ns) não cancelado(s).` : '\nTudo cancelado.');
  return falhas;
}

/* ---------- criar e conferir ---------- */
async function verificar() {
  const letras = Date.now().toString(36).toUpperCase();
  const registro = `${MARCA}${letras}`;
  // letras no lugar dos números: nome de pessoa costuma ser recusado com dígitos
  const aluno = `Aluno Ficticio ${letras.replace(/\d/g, (d) => 'ABCDEFGHIJ'[d])}`;
  const regras = await passo('Regras da escola para o contrato', async () => {
    const r = await kedu.regrasDoContrato();
    if (r.dias.length && !r.dias.includes(DIA)) DIA = r.dias.find((x) => x >= DIA) || r.dias.at(-1);
    if (r.quantidades.length && !r.quantidades.includes(QTD)) QTD = r.quantidades.filter((x) => x <= 12).at(-1) || r.quantidades[0];
    VENCIMENTOS = Array.from({ length: QTD }, (_, i) => `${ANO + Math.floor(i / 12)}-${dois((i % 12) + 1)}-${dois(DIA)}`);
    return { ...r, info: `dias ${r.dias.join(', ') || 'NENHUM cadastrado'}; parcelas ${r.quantidades.join(', ') || 'NENHUMA quantidade cadastrada'}` };
  });
  console.log(`Sandbox da Kedu. Matrícula ${registro}, ${aluno}.\n${QTD} parcelas de ${brl(INTEGRAL)}, com ${brl(DESCONTO)} de desconto até o vencimento, todo dia ${DIA}.\n`);

  const estrutura = await passo(`Ano letivo ${ANO}, nível, série e turma`, async () => {
    const criados = [];
    let ano = await anoLetivo();
    if (!ano) { await executar('mutation($d: AddAcademicYearDataInput!) { addAcademicYear(data: $d) { __typename } }', { d: { companyId: empresaId, year: String(ANO) } }); criados.push('ano'); ano = exige(await anoLetivo(), 'O ano foi criado, mas não apareceu na consulta.'); }
    const nivelDe = (a) => vivos(a.academicLevels).find((n) => n.level === 'FUNDAMENTAL_I');
    if (!nivelDe(ano)) { await executar('mutation($d: AddAcademicLevelDataInput!) { addAcademicLevel(data: $d) { __typename } }', { d: { academicYearId: ano.id, level: 'FUNDAMENTAL_I' } }); criados.push('nível'); ano = await anoLetivo(); }
    const nivel = () => exige(nivelDe(ano), 'O nível foi criado, mas não apareceu na consulta.');
    if (!vivos(nivel().academicSeries).length) {
      await executar('mutation($d: AddAcademicSerieDataInput!) { addAcademicSerie(data: $d) { __typename } }', { d: {
        academicLevelId: nivel().id, serie: '1º ano', enrollmentTotalInstallmentValue: 0, enrollmentInstallmentQuantity: 0, enrollmentInstallmentValue: 0, enrollmentTotalDiscountIsPercentage: false, enrollmentTotalDiscount: 0, enrollmentDiscount: 0,
        contractTotalInstallmentValue: Math.round(INTEGRAL * QTD * 100) / 100, contractInstallmentQuantity: QTD, contractInstallmentValue: INTEGRAL, punctualityDiscountIsPercentage: false, punctualityDiscount: 0, withdrawalFeeIsPercentage: true, withdrawalFee: 0 } });
      criados.push('série'); ano = await anoLetivo();
    }
    // prefere uma série que já tenha turma
    const serieDe = () => exige(vivos(nivel().academicSeries).sort((a, b) => vivos(b.academicClasses).length - vivos(a.academicClasses).length)[0], 'A série foi criada, mas não apareceu na consulta.');
    if (!vivos(serieDe().academicClasses).length) { await executar('mutation($d: AddAcademicClassDataInput!) { addAcademicClass(data: $d) { __typename } }', { d: { academicSerieId: serieDe().id, class: 'A' } }); criados.push('turma'); ano = await anoLetivo(); }
    const serie = serieDe();
    const turma = exige(vivos(serie.academicClasses)[0], 'A turma foi criada, mas não apareceu na consulta.');
    return { ano: ano.id, nivel: nivel().id, serie: serie.id, turma: turma.id, info: `${serie.serie}, turma ${turma.class}${criados.length ? ` (criados agora: ${criados.join(', ')})` : ' (já existiam)'}` };
  });

  const responsavel = await passo('Responsável fictício', async () => {
    let ref = await kedu.acharResponsavel(RESPONSAVEL.cpf);
    const novo = !ref;
    if (novo) ref = await kedu.incluirResponsavel(RESPONSAVEL);
    return { ref, id: exige(await idPorRef('financialOwners', ref), 'Não achei o código do responsável.'), info: novo ? 'criado' : 'já existia' };
  });
  const dependente = await passo('Aluno fictício', async () => {
    const ref = await kedu.incluirDependente({ nome_completo: aluno }, responsavel.ref);
    return { id: exige(await idPorRef('dependents', ref), 'Não achei o código do aluno.'), info: 'criado' };
  });
  const matricula = await passo('Matrícula (addEnrollment)', async () => {
    const d = await executar('mutation($d: AddEnrollmentDataInput!) { addEnrollment(data: $d) { id } }', { d: {
      dependentId: dependente.id, financialOwnerId: responsavel.id, registry: registro, targetYear: ANO, academicYearId: estrutura.ano, academicLevelId: estrutura.nivel, academicSerieId: estrutura.serie, shift: 'MANHA',
      ...(centroCustoId ? { costCenterId: centroCustoId } : {}) } });
    return { id: d.addEnrollment.id, info: `código ${d.addEnrollment.id}` };
  });
  const pdf = pdfFicticio(['CONTRATO FICTICIO, SEM VALOR', 'Verificacao da integracao no sandbox da Kedu.', `Matricula ${registro}`, aluno, `Ano letivo ${ANO}`]);
  const contrato = await passo('Contrato com o PDF assinado (upsertContract)', async () => {
    const d = await executarComArquivo('mutation($d: UpsertContractDataInput!) { upsertContract(data: $d) }', {
      dependentId: dependente.id, financialOwnerId: responsavel.id, companyId: empresaId, enrollmentId: matricula.id, type: 'REGULAR',
      totalInstallmentValue: Math.round(INTEGRAL * QTD * 100) / 100, installmentQuantity: QTD, installmentValue: INTEGRAL, installmentsMaturity: DIA, remainingInstallmentsMaturity: DIA, startDateInstallment: meiaNoite(VENCIMENTOS[0]), lastDayInstallment: meiaNoite(VENCIMENTOS.at(-1)),
      useDueDateAsDiscountLimitDate: true, punctualityDiscount: DESCONTO, punctualityDiscountIsPercentage: false,
      generateDigitalAcceptance: false, generateEnrollmentPaymentPlan: false, sendNotification: false, sendEmail: false, manualContract: true,
    }, 'manualContractFile', pdf).catch((e) => { throw new Error(/dia de vencimento/i.test(e.message) && !regras.dias.length ? `${e.message}\n        A escola não tem nenhum dia de vencimento cadastrado na Kedu: peça a eles para cadastrar.` : e.message); });
    exige(d.upsertContract, 'A Kedu respondeu que não gravou o contrato.');
    const c = exige(vivos((await matriculaPorId(matricula.id))?.contracts).at(-1), 'O contrato foi aceito, mas não apareceu na matrícula.');
    return { ...c, info: `código ${c.id}` };
  });
  const documento = await semParar('PDF nos documentos do responsável (validação da Kedu)', async () => {
    const d = await executarComArquivo('mutation($d: AddFinancialOwnerContractDocumentUploadInput!) { addFinancialOwnerContractDocumentUpload(data: $d) }', { financialOwnerId: responsavel.id, dependentId: dependente.id, enrollmentId: matricula.id, year: String(ANO), targetYear: ANO }, 'file', pdf);
    exige(d.addFinancialOwnerContractDocumentUpload, 'A Kedu respondeu que não recebeu o documento.');
    return {};
  });
  const plano = await passo('Parcelas a partir do contrato (createContractPaymentPlan)', async () => {
    if (!contrato.paymentPlan) {
      const d = await executar('mutation($c: Int!) { createContractPaymentPlan(contractId: $c) }', { c: contrato.id });
      exige(d.createContractPaymentPlan, 'A Kedu respondeu que não gerou as parcelas.');
    }
    // a geração pode ser feita em segundo plano: consulta por até 1 minuto
    for (let i = 0; i < 12; i += 1) {
      const c = (await matriculaPorId(matricula.id)).contracts.find((x) => x.id === contrato.id);
      const parcelas = c?.paymentPlan ? await parcelasDoPlano(c.paymentPlan.refId) : [];
      if (parcelas.length >= QTD || (i === 11 && parcelas.length)) return { contrato: c, parcelas: parcelas.sort((a, b) => a.dueDate.localeCompare(b.dueDate)), info: `${parcelas.length} parcela(s)` };
      if (i === 11) throw new Error(`As parcelas não apareceram em 1 minuto${c?.paymentPlanScheduled ? '. A Kedu diz que estão agendadas' : ''}.`);
      await new Promise((r) => { setTimeout(r, 5000); });
    }
    return null;
  });
  const turma = await semParar('Turma, como na efetivação (addClassAssignment)', async () => {
    const d = await executar('mutation($d: AddClassAssignmentDataInput!) { addClassAssignment(data: $d) }', { d: { dependentId: dependente.id, registry: registro, academicClassId: estrutura.turma } });
    exige(d.addClassAssignment, 'A Kedu respondeu que não gravou a turma.');
    const m = await matriculaPorId(matricula.id);
    exige(m.academicClassId === estrutura.turma, 'A turma foi aceita, mas não apareceu na matrícula.');
    return { info: `matrícula com situação ${m.status}` };
  });

  /* ---------- conferência ---------- */
  console.log('\nCONFERÊNCIA');
  let ruins = 0;
  const confere = (nome, ok, veio) => { if (!ok) ruins += 1; console.log(`${ok ? 'SIM' : 'NÃO'}     ${nome}${ok ? '' : `. Veio: ${veio}`}`); };
  const p = plano.parcelas;
  const unicos = (f) => [...new Set(p.map(f))].join(', ') || 'nada';
  const semInfo = (nome) => console.log(`?       ${nome}: este ambiente da Kedu não informa. Confira no portal.`);
  if (plano.contrato.isGuaranteed === undefined) semInfo('Contrato garantido'); else confere('Contrato garantido', plano.contrato.isGuaranteed, 'contrato sem garantia');
  if (p.every((b) => b.isGuaranteed === undefined)) semInfo('Parcelas garantidas'); else confere('Todas as parcelas garantidas', p.every((b) => b.isGuaranteed), `${p.filter((b) => b.isGuaranteed).length} de ${p.length}`);
  const cc = p[0]?.paymentPlan?.costCenter;
  console.log(`?       Centro de custo das parcelas: ${cc ? `${cc.id} ${cc.name} (${cc.garantivel ? 'com garantia' : 'SEM garantia'})` : 'nenhum'}`);
  confere(`${QTD} parcelas`, p.length === QTD, p.length);
  confere(`Valor integral de ${brl(INTEGRAL)} em cada uma`, p.every((b) => Number(b.value) === INTEGRAL), unicos((b) => brl(b.value)));
  confere('Vencimentos iguais aos nossos', p.map((b) => b.dueDate.slice(0, 10)).join() === VENCIMENTOS.join(), unicos((b) => b.dueDate.slice(0, 10)));
  confere('Integração financeira do .env', p.every((b) => b.financialIntegrationId === integracaoId), unicos((b) => b.financialIntegrationId));
  const noDia = await semParar('Consultar o valor no vencimento e depois', async () => ({ antes: await kedu.valorAtualizado(p[0].refId, VENCIMENTOS[0]), depois: await kedu.valorAtualizado(p[0].refId, `${ANO}-01-20`) }));
  if (noDia) {
    confere(`Até o vencimento, ${brl(INTEGRAL - DESCONTO)}`, Math.abs(noDia.antes - (INTEGRAL - DESCONTO)) < 0.01, brl(noDia.antes));
    confere('Depois do vencimento, integral ou mais', noDia.depois >= INTEGRAL, brl(noDia.depois));
  } else ruins += 1;
  if (!documento) ruins += 1;
  if (!turma) ruins += 1;
  const d1 = p[0];
  console.log(`\nDetalhes da 1ª parcela: situação ${d1.billingStatus}, desconto ${d1.discount ?? 'vazio'}, pontualidade ${JSON.stringify(d1.punctualDiscounts?.map(({ value, isPercentage, day, discountRules }) => ({ value, isPercentage, day, discountRules })) ?? null)}, linha digitável ${d1.digitableLine || d1.boletos?.some((b) => b.digitableLine) ? 'veio' : 'ainda não veio'}, Pix ${d1.pixCode || d1.boletos?.some((b) => b.pixCode) ? 'veio' : 'não veio'}.`);
  await semParar('Endereço do boleto da 1ª parcela', async () => ({ info: await kedu.enderecoBoleto(d1.refId) }));
  console.log(ruins ? `\nRESULTADO: ${ruins} ponto(s) para resolver antes da etapa 2.` : '\nRESULTADO: aprovado. Mande esta tela.');
  console.log('Quando terminar de olhar no portal da Kedu: node scripts/verificar-garantia-kedu.js --cancelar');
  return ruins;
}

try {
  process.exitCode = (await (process.argv.includes('--cancelar') ? cancelar() : verificar())) ? 1 : 0;
} catch (e) {
  if (!e.mostrado) console.log(`FALHOU  ${e.message}`);
  console.log('\nParou aqui. Copie esta tela e me mande. Nada mudou no sistema da escola.');
  process.exitCode = 1;
}
