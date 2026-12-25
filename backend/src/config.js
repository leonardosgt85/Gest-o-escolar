import 'dotenv/config';
import fs from 'node:fs';

// No Windows o LibreOffice não entra no PATH: procura nos locais padrão de instalação.
function achaSoffice() {
  if (process.platform !== 'win32') return 'soffice';
  const pastas = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files'].filter(Boolean);
  for (const base of pastas) {
    const caminho = `${base}\\LibreOffice\\program\\soffice.exe`;
    if (fs.existsSync(caminho)) return caminho;
  }
  return 'soffice';
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3001),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  sessionMinutes: Number(process.env.SESSION_MINUTES || 40),
  cookieName: 'csm_session',
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER || 'csm',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'csm_gestao',
    schema: process.env.DB_SCHEMA || 'public',
  },
  // Autentique (assinatura eletrônica). Sem token, o sistema usa o modo "simulado" (somente desenvolvimento).
  autentique: {
    token: process.env.AUTENTIQUE_KEY || process.env.AUTENTIQUE_TOKEN || '', // aceita os dois nomes
    url: process.env.AUTENTIQUE_URL || 'https://api.autentique.com.br/v2/graphql',
    // Documentos "sandbox" não consomem créditos e são apagados depois de alguns dias.
    assinatura: process.env.AUTENTIQUE_ASSINATURA || 'DRAW',
    verificacao: (process.env.AUTENTIQUE_VERIFICACAO ?? '').trim().toUpperCase(),
    sandbox: (process.env.AUTENTIQUE_SANDBOX ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true',
    webhookSecret: process.env.AUTENTIQUE_WEBHOOK_SECRET || '',
  },
  // Kedu (cobrança). Endereço fixo no sandbox: valores fictícios, nada é cobrado. Sem e-mail e senha, a cobrança fica desligada.
  kedu: {
    ambiente: 'sandbox',
    url: 'https://sandbox-api.kedutech.com.br/graphql/',
    // Acesso do sandbox: com e-mail e senha o sistema busca e renova o token sozinho.
    email: (process.env.KEDU_EMAIL || '').trim(),
    senha: process.env.KEDU_SENHA || '',
    empresaId: Number(process.env.KEDU_EMPRESA_ID) || 0,
    integracaoId: Number(process.env.KEDU_INTEGRACAO_ID) || 0,
    centroCustoId: Number(process.env.KEDU_CENTRO_CUSTO_ID) || 0,
    cartao: !/^(nao|não|false|0)$/i.test((process.env.KEDU_CARTAO || '').trim()), // KEDU_CARTAO=nao esconde o cartão da família
    garantia: !/^(nao|não|false|0)$/i.test((process.env.KEDU_GARANTIA || '').trim()), // KEDU_GARANTIA=nao gera as parcelas sem contrato na Kedu
    avisoToken: process.env.KEDU_AVISO_TOKEN || '',
    // No sandbox só saem dados fictícios: responsáveis com e-mail @teste.invalid ou desta lista (separada por vírgula).
    emailsPermitidos: (process.env.KEDU_EMAILS_PERMITIDOS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
  },
  // OpenAI: leitura do histórico escolar. Sem chave, o histórico é preenchido à mão.
  openai: {
    chave: (process.env.KEY_GPT_API || '').trim(),
    lerDoLink: /^(sim|1|true)$/i.test((process.env.HISTORICO_LER_DO_LINK || '').trim()), // lê sozinho o histórico enviado pela família
    modelo: (process.env.OPENAI_MODELO || 'gpt-6.2-sol').trim(),
  },
  sofficePath: process.env.SOFFICE_PATH || achaSoffice(), // LibreOffice, para converter .docx em PDF antes do envio
  seed: {
    adminEmail: process.env.SEED_ADMIN_EMAIL || 'admin@csm.local',
    adminPassword: process.env.SEED_ADMIN_PASSWORD || 'Admin@123',
  },
};
