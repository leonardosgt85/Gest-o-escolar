// Cria no SANDBOX da Kedu uma família fictícia com parcelas vencidas, para ver a tela Financeiro › Inadimplência com dados.
// Não mexe no banco do sistema. Uso, na pasta backend:
//   node scripts/simular-inadimplencia-kedu.js              cria (repetir não duplica)
//   node scripts/simular-inadimplencia-kedu.js --cancelar   cancela as parcelas criadas aqui
import { config } from '../src/config.js';
import { executar } from '../src/integracoes/kedu/cliente.js';
import * as kedu from '../src/integracoes/kedu/index.js';
import { somaDias, somaDiasUteis } from '../src/services/diasUteis.js';

if (new URL(config.kedu.url).hostname !== 'sandbox-api.kedutech.com.br' || kedu.ambiente() !== 'sandbox') { console.log('Este script só roda no sandbox da Kedu. Nada foi feito.'); process.exit(1); }
if (!kedu.pronta()) { console.log('Faltam dados da Kedu no backend/.env. Nada foi feito.'); process.exit(1); }

const MARCA = 'SIMULACAO-INADIMPLENCIA'; // é por ele que o script reconhece o que criou
const VALOR = 100;
const RESPONSAVEL = { nome: 'Familia Ficticia da Inadimplencia', cpf: '11144477735', email: 'inadimplencia@teste.invalid', cep: '78000000', rua: 'Rua Fictícia', numero: '100', bairro: 'Centro', cidade: 'Cuiabá', uf: 'MT' };
const ALUNO = { nome_completo: 'Aluno Ficticio da Inadimplencia' };
const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(new Date());
const br = (iso) => iso.split('-').reverse().join('/');
const mostrar = (p) => p.cobrancas.forEach((x) => console.log(`        vencimento ${br(x.vencimento)}, R$ ${x.valor.toFixed(2).replace('.', ',')}, situação ${x.status}`));

/** Planos criados aqui que ainda têm parcela valendo. */
async function abertos() {
  const d = await executar('query($w: PaymentPlanFilterInput) { paymentPlans(take: 50, where: $w) { items { refId description } } }', { w: { description: { startsWith: MARCA }, companyId: { eq: config.kedu.empresaId }, deleted: { eq: false } } });
  const l = [];
  for (const x of d.paymentPlans?.items || []) if (String(x.description).startsWith(MARCA)) { const p = await kedu.planoPorRef(x.refId); if (p?.cobrancas.some((c) => !['CANCELED', 'AWAITING_CANCELLATION'].includes(c.status))) l.push({ ...p, nome: x.description }); }
  return l;
}

async function cancelar() {
  let n = 0;
  for (const p of await abertos()) {
    const r = await kedu.cancelarPlano(p.ref, 'Simulação concluída');
    if (r.falhas) throw new Error(`${r.falhas} de ${r.total} parcelas não foram canceladas. Tente de novo mais tarde.`);
    n += r.total;
  }
  console.log(n ? `OK      ${n} parcela(s) cancelada(s). Clique em Atualizar no Financeiro.` : 'Nada para cancelar.');
}

async function criar() {
  let responsavelRef = await kedu.acharResponsavel(RESPONSAVEL.cpf);
  if (!responsavelRef) responsavelRef = await kedu.incluirResponsavel(RESPONSAVEL);
  console.log('OK      Responsável fictício');
  const dependenteRef = (await kedu.acharDependente(ALUNO.nome_completo, responsavelRef)) || (await kedu.incluirDependente(ALUNO, responsavelRef));
  console.log('OK      Aluno fictício');
  const abrir = async (identificador, datas) => {
    const p = (await abertos()).find((x) => x.nome === identificador);
    if (p) { console.log('OK      As parcelas já existiam'); return p; }
    const ref = await kedu.criarPlano({ responsavelRef, dependenteRef, identificador, parcelas: datas.map((vencimento, i) => ({ numero: i + 1, vencimento, valor: VALOR, desconto: 0 })) });
    return kedu.planoPorRef(ref);
  };
  const datas = [100, 45, 15].map((n) => somaDias(hoje, -n));
  try {
    let p = await abrir(MARCA, datas);
    // o boleto pode levar um tempo para ser registrado; antes disso, o sistema não conta como atraso
    for (let i = 0; i < 12 && p?.cobrancas.some((x) => x.status.startsWith('AWAITING')); i += 1) { await new Promise((r) => { setTimeout(r, 5000); }); p = await kedu.planoPorRef(p.ref); }
    if (!p) throw new Error('As parcelas foram aceitas, mas não apareceram na consulta. Rode de novo em instantes.');
    console.log('OK      Parcelas vencidas'); mostrar(p);
    if (p.cobrancas.some((x) => x.status.startsWith('AWAITING'))) console.log('\nA Kedu ainda está gerando os boletos. Até terminar, eles aparecem em "Vencidas que não são cobradas".');
    console.log('\nAgora: Financeiro › Inadimplência › Atualizar.');
  } catch (e) {
    if (e.temporario || !/recusou/.test(e.message)) throw e;
    console.log(`RECUSOU Parcela com data passada: ${e.message}`);
    const p = await abrir(`${MARCA}-HOJE`, [hoje]);
    console.log('OK      Criei uma parcela que vence hoje'); if (p) mostrar(p);
    console.log(`\nEla conta como atraso a partir de ${br(somaDias(somaDiasUteis(hoje, 2), 1))}, depois do prazo de 2 dias úteis do banco.`);
  }
  console.log('Para desfazer: node scripts/simular-inadimplencia-kedu.js --cancelar');
}

try { await (process.argv.includes('--cancelar') ? cancelar() : criar()); } catch (e) { console.log(`FALHOU  ${e.message}\n\nMande esta tela. Nada mudou no sistema da escola.`); process.exitCode = 1; }
