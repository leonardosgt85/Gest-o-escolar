// Confere se este ambiente da Kedu conhece todos os campos que o sistema usa. NÃO executa nenhuma operação: não cria, não altera e não consulta cadastro.
// Como: cada pedido vai junto de uma consulta vazia, e só a vazia é executada. A Kedu confere os campos dos dois.
// Uso, na pasta backend: node scripts/verificar-campos-kedu.js
import { config } from '../src/config.js';
import * as kedu from '../src/integracoes/kedu/index.js';

if (new URL(config.kedu.url).hostname !== 'sandbox-api.kedutech.com.br') { console.log('Este script só roda no sandbox da Kedu. Nada foi feito.'); process.exit(1); }
if (!kedu.pronta()) { console.log('Faltam dados da Kedu no backend/.env. Nada foi feito.'); process.exit(1); }

const REF = '00000000-0000-4000-8000-000000000000';
const buscar = globalThis.fetch;
let recusas = [];
await kedu.entrar(); // o login é a única chamada de verdade
globalThis.fetch = async (url, opcoes) => {
  if (String(url) !== config.kedu.url) throw new Error('endereço inesperado');
  const { query } = typeof opcoes.body === 'string' ? JSON.parse(opcoes.body) : JSON.parse(opcoes.body.get('operations'));
  const documento = `${query.replace(/^\s*(query|mutation)\b/, '$1 Conferida ')} query SoConfere { __typename }`;
  const res = await buscar(url, { ...opcoes, headers: { 'content-type': 'application/json', authorization: opcoes.headers.authorization }, body: JSON.stringify({ query: documento, operationName: 'SoConfere' }) });
  const json = await res.json().catch(() => ({ errors: [{ message: `erro ${res.status}` }] }));
  if (json.errors?.length) { recusas.push(...json.errors.map((e) => e.message)); return new Response(JSON.stringify(json), { status: res.status }); }
  // resposta de mentira, para as funções de dois passos chegarem ao segundo
  return new Response(JSON.stringify({ data: { dependents: { items: [{ id: 1, refId: REF, name: 'x', financialOwners: [] }] }, financialOwners: { items: [{ id: 1, refId: REF, name: 'x' }] } } }), { status: 200 });
};
const pessoa = { nome: 'x', cpf: '0', email: 'x@teste.invalid', cep: '0', rua: 'x', numero: '1', bairro: 'x', cidade: 'x', uf: 'MT' };
const pdf = { nome: 'x.pdf', conteudo: Buffer.from('%PDF-') };
const termos = { valor: 1, desconto: 1, dia: 10, vencimentos: ['2027-01-10', '2027-02-10'] };
const matricula = { registro: 'x', ano: 2027, dependente: 1, responsavel: 1, estrutura: { ano: 1, nivel: 1, serie: 1 }, turno: 'Matutino', isento: true };
const LISTA = [
  ['Procurar responsável', () => kedu.acharResponsavel('0')], ['Incluir responsável', () => kedu.incluirResponsavel(pessoa)], ['Ler responsável', () => kedu.responsavelPorRef(REF)], ['Atualizar responsável', () => kedu.atualizarResponsavel(REF, pessoa)],
  ['Procurar aluno', () => kedu.acharDependente('x', REF)], ['Incluir aluno', () => kedu.incluirDependente({ nome_completo: 'x' }, REF)], ['Ligar aluno ao responsável', () => kedu.ligarResponsavel(REF, REF.replace('4', '5'))], ['Renomear aluno', () => kedu.renomearDependente(REF, 'x')], ['Código do aluno', () => kedu.codigoDoDependente(REF)],
  ['Ano, nível, série e turma', () => kedu.anoLetivo(2027)], ['Criar ano', () => kedu.criarAno(2027)], ['Criar nível', () => kedu.criarNivel(1, 'MEDIO')], ['Criar série', () => kedu.criarSerie(1, 'x', { valor: 1, quantidade: 1 })], ['Criar turma', () => kedu.criarTurma(1, 'A', 'Matutino')],
  ['Regras do contrato', () => kedu.regrasDoContrato()], ['Procurar matrícula', () => kedu.acharMatricula(matricula)], ['Incluir matrícula', () => kedu.incluirMatricula(matricula)], ['Atualizar matrícula', () => kedu.atualizarMatricula(1, matricula)], ['Cancelar matrícula', () => kedu.cancelarMatricula(1, 'x')], ['Ler matrícula completa', () => kedu.matriculaCompleta(1)], ['Matrículas do ano', () => kedu.matriculasDoAno(2027)],
  ['Gravar contrato', () => kedu.gravarContrato({ matricula: 1, responsavel: 1, dependente: 1, termos }, pdf)], ['Gerar parcelas do contrato', () => kedu.gerarParcelasDoContrato(1)], ['Enviar documento', () => kedu.enviarDocumento({ responsavel: 1, dependente: 1, matricula: 1, ano: 2027 }, pdf)], ['Situação do documento', () => kedu.situacaoDoDocumento(1)],
  ['Informar turma', () => kedu.informarTurma({ dependente: 1, registro: 'x', turma: 1 })], ['Trocar turma', () => kedu.trocarTurma({ dependente: 1, matricula: 1, turma: 1 })],
  ['Ler parcelas', () => kedu.planoPorRef(REF)], ['Gerar parcelas sem contrato', () => kedu.criarPlano({ responsavelRef: REF, dependenteRef: REF, identificador: 'x', parcelas: [{ numero: 1, vencimento: '2027-01-10', valor: 1, desconto: 1 }] })], ['Cancelar parcelas', () => kedu.cancelarPlano(REF, 'x')], ['Endereço do boleto', () => kedu.enderecoBoleto(REF)], ['Valor com juros', () => kedu.valorAtualizado(REF, '2027-01-10')],
  ['Baixa manual', () => kedu.baixaManual({ ref: REF, valor: 1, desconto: 1, data: '2027-01-10', forma: 'dinheiro', nota: 'x' })], ['Desfazer baixa', () => kedu.desfazerBaixa(REF, 'x')], ['Vencidas do responsável', () => kedu.vencidasDoResponsavel('0', '2027-01-10')],
  ['Links de cartão', () => kedu.linksDaCobranca(1)], ['Criar link de cartão', () => kedu.criarLinkCartao({ codigo: 1, expira: '2027-01-10T03:00:00.000Z' })], ['Cancelar link de cartão', () => kedu.cancelarLinkCartao(REF, 'x')],
  ['Financeiro: relatório de cobranças', () => kedu.conferirRelatorios.relatorio(2027)], ['Financeiro: cobranças em páginas', () => kedu.conferirRelatorios.cobrancas(2027)], ['Financeiro: repasse', () => kedu.repasseDoAno(2027)],
  ['Avisos cadastrados', () => kedu.avisosCadastrados()], ['Cadastrar aviso', () => kedu.cadastrarAviso('https://x')], ['Avisos não entregues', () => kedu.avisosNaoEntregues('2027-01-10T03:00:00.000Z')],
];
console.log = ((log) => (...a) => { if (!/^Kedu: este ambiente/.test(String(a[0]))) log(...a); })(console.log);
let falhas = 0;
for (const [nome, fn] of LISTA) {
  recusas = [];
  let recusou = null;
  try { await fn(); } catch (e) { if (/A Kedu (recusou|aceitou o login)|Não foi possível/.test(e.message)) recusou = e.message; } // o resto é só a resposta de mentira
  const unicas = [...new Set(recusas)];
  if (recusou) { falhas += 1; console.log(`FALTA   ${nome}`); for (const m of unicas.length ? unicas : [recusou]) console.log(`          ${m}`); } else console.log(`OK      ${nome}${unicas.length ? ` (segue sem: ${unicas.map((m) => /`(\w+)`/.exec(m)?.[1] || m).join(', ')})` : ''}`);
}
console.log(falhas ? `\n${falhas} de ${LISTA.length} operações precisam de ajuste. Mande esta tela.` : `\nAs ${LISTA.length} operações são aceitas por este ambiente.`);
process.exitCode = falhas ? 1 : 0;
