// Aviso de pagamento da Kedu: mostra o que está cadastrado e cadastra o endereço do nosso sistema.
// Uso, na pasta backend:
//   node scripts/cadastrar-aviso-kedu.js                                    só consulta
//   node scripts/cadastrar-aviso-kedu.js --cadastrar https://seu-endereco   cadastra https://seu-endereco/api/kedu/aviso
import { config } from '../src/config.js';
import * as kedu from '../src/integracoes/kedu/index.js';

const i = process.argv.indexOf('--cadastrar');
const base = i > 0 ? process.argv[i + 1] : null;
const sair = (texto) => { console.log(texto); process.exit(1); };
console.log(`Ambiente da Kedu: ${kedu.ambiente()}`);
if (!kedu.ligada()) sair('Faltam KEDU_EMAIL e KEDU_SENHA no backend/.env.');
try {
  const atuais = await kedu.avisosCadastrados();
  console.log(atuais.length ? 'Cadastrados na Kedu:' : 'Nenhum aviso cadastrado na Kedu.');
  for (const a of atuais) console.log(`  ${a.ativo ? 'ligado   ' : 'desligado'} ${a.url} (${a.eventos.length} eventos)`);
  if (i > 0) {
    let url;
    try { url = new URL('/api/kedu/aviso', base); } catch { sair('Informe o endereço completo, por exemplo: --cadastrar https://sistema.csm.com.br'); }
    if (url.protocol !== 'https:' || /^(localhost|127\.|10\.|192\.168\.)/.test(url.hostname)) sair('O endereço precisa ser público e começar com https://. No computador local o aviso não chega: o sistema consulta sozinho.');
    if (config.kedu.avisoToken.length < 24) sair('KEDU_AVISO_TOKEN precisa ter pelo menos 24 caracteres. Gere um com:\n  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
    if (atuais.some((a) => a.url === url.href && a.ativo)) sair('Este endereço já está cadastrado. Nada foi feito.');
    if (!(await kedu.cadastrarAviso(url.href))) sair('A Kedu respondeu que não cadastrou.');
    console.log(`\nCadastrado: ${url.href}`);
  }
} catch (e) { sair(`FALHOU: ${e.message}`); }
