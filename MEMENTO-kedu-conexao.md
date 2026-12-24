# Kedu, etapa 1: conexão

Só consulta a Kedu (sandbox). Não cria cobrança e não mexe no banco.

| Arquivo | Ação |
|---|---|
| backend/src/config.js | Substituir (só ganhou o bloco `kedu`) |
| backend/.env.example | Substituir (só ganhou o bloco da Kedu; o seu `.env` não muda) |
| backend/src/integracoes/kedu/cliente.js | Novo: conexão, chave, tempo limite e erros |
| backend/src/integracoes/kedu/operacoes.js | Novo: chamadas da API |
| backend/src/integracoes/kedu/conversor.js | Novo: tradução dos dados |
| backend/src/integracoes/kedu/index.js | Novo: porta de entrada e travas |
| backend/scripts/verificar-kedu.js | Novo: verifica a chave e lista os códigos |

Rodar, na pasta backend: `node scripts/verificar-kedu.js`
