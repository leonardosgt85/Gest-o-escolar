import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { modo as modoAutentique, sofficeDisponivel } from './services/autentique.js';
import { enviarPendentes } from './services/cobrancasService.js';
import { rotinaPagamentos } from './services/keduPagamentosService.js';
import { acertarPendentes } from './services/keduMatriculaService.js';
import { atualizarVencidas } from './services/dashboardService.js';
import { compararDeMadrugada } from './services/keduRelacaoService.js';
import { importarDeMadrugada } from './services/financeiroService.js';
import { limparExpiradas } from './services/sessionService.js';

try {
  await db.raw('select 1');
} catch (e) {
  console.error(`\nNão foi possível conectar ao Postgres (${config.db.host}:${config.db.port}/${config.db.database}).`);
  console.error('Suba o banco (docker compose up -d) e rode: npm run db:setup\n');
  console.error(e.message);
  process.exit(1);
}

const app = createApp();
app.listen(config.port, () => {
  console.log(`API CSM rodando em http://localhost:${config.port}`);
  if (modoAutentique() === 'autentique') {
    void sofficeDisponivel().then((ok) => {
      if (!ok) console.warn('[AVISO] LibreOffice não encontrado: os documentos irão como .docx e o Autentique mostrará todas as opções de assinatura. Instale com scripts/instalar-libreoffice.sh (Linux) ou defina SOFFICE_PATH.');
    });
  }
});
// baixas de parcelas recebidas na escola que a Kedu ainda não validou
let enviando = false;
setInterval(() => {
  if (enviando) return;
  enviando = true;
  enviarPendentes().catch((e) => console.error('Baixas pendentes:', e.message)).then(acertarPendentes).catch((e) => console.error('Matrículas na Kedu:', e.message)).then(rotinaPagamentos).catch((e) => console.error('Pagamentos da Kedu:', e.message)).then(compararDeMadrugada).catch((e) => console.error('Relação de alunos na Kedu:', e.message)).then(atualizarVencidas).catch((e) => console.error('Parcelas vencidas:', e.message)).then(importarDeMadrugada).catch((e) => console.error('Relatórios da Kedu:', e.message)).finally(() => { enviando = false; });
}, 5 * 60 * 1000).unref();
setInterval(() => limparExpiradas().catch(() => {}), 60 * 60 * 1000).unref();
