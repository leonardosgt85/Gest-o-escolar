// Verifica a chave da OpenAI e o acesso ao modelo. Não envia documento e não gasta crédito.
// Uso, na pasta backend: node scripts/verificar-openai.js
import { config } from '../src/config.js';
import { ligada, verificarModelo } from '../src/integracoes/openai/index.js';

if (!ligada()) { console.log('Chave: NÃO encontrada. Confira KEY_GPT_API no arquivo backend/.env.'); process.exit(1); }
console.log(`Modelo: ${config.openai.modelo}`);
try {
  await verificarModelo();
  console.log('Chave aceita e modelo disponível. O crédito só é conferido na primeira leitura.');
} catch (e) { console.log(`FALHOU. ${e.message}`); process.exitCode = 1; }
