// Verifica a conexão com a Kedu e mostra os códigos para o .env. Só consulta: não cria nem altera nada.
// Uso, na pasta backend: node scripts/verificar-kedu.js
import { config } from '../src/config.js';
import { entrar, ligada, listarCentrosDeCusto, listarEscolas, listarIntegracoes } from '../src/integracoes/kedu/index.js';

console.log(`Endereço: ${config.kedu.url}`);
if (!ligada()) {
  console.log('Login: faltam KEDU_EMAIL e KEDU_SENHA no arquivo backend/.env.');
  process.exit(1);
}
try {
  await entrar(); // a senha e o token nunca são mostrados
  console.log('Login: aceito. Token recebido.');
} catch (e) {
  console.log(`Login: FALHOU. ${e.message}`);
  process.exit(1);
}

let falhas = 0;
async function mostrar(titulo, consultar, linha) {
  try {
    const r = await consultar();
    const itens = r?.items || [];
    console.log(`\n${titulo}: ${r?.totalCount ?? itens.length}`);
    for (const i of itens) console.log(`  ${linha(i)}`);
  } catch (e) { falhas += 1; console.log(`\n${titulo}: FALHOU. ${e.message}`); }
}
await mostrar('Escolas (KEDU_EMPRESA_ID)', listarEscolas, (i) => `${i.id}  ${i.name}`);
await mostrar('Integrações financeiras (KEDU_INTEGRACAO_ID)', listarIntegracoes, (i) => `${i.id}  ${i.description}  [${i.chargeMethodType}, ${i.environmentType}]`);
await mostrar('Centros de custo (KEDU_CENTRO_CUSTO_ID)', listarCentrosDeCusto, (i) => `${i.id}  ${i.name}  [escola ${i.companyId ?? 'todas'}${i.garantivel ? ', com garantia' : ''}]`);
console.log(falhas ? `\n${falhas} de 3 consultas falharam.` : '\nConexão funcionando.');
process.exitCode = falhas ? 1 : 0;
