# Correções + cobrança Kedu (sandbox)

Extraia por cima da raiz do projeto. Funciona com ou sem o pacote de correções anterior.

## Novos
| Arquivo | Função |
|---|---|
| backend/migrations/019_cobrancas.js | Cria 3 tabelas; não altera as existentes |
| backend/src/integracoes/kedu/ (4 arquivos) | Tudo que fala com a Kedu |
| backend/src/services/cobrancasService.js | Regras da cobrança |
| backend/src/routes/cobrancas.js | Rotas da tela |
| backend/scripts/verificar-kedu.js | Confere a conexão |
| frontend/src/components/Cobrancas.tsx e cobrancas.css | Quadro de cobranças |

## Alterados pela cobrança
backend: .env.example, src/config.js, src/app.js, src/routes/matriculas.js, src/services/matriculasService.js
frontend/src: lib/matriculas.ts, pages/academico/MatriculaFluxo.tsx, pages/academico/MatriculaTimeline.tsx

## E-mail do responsável dentro da matrícula
backend/src: services/matriculasService.js, routes/matriculas.js
frontend/src/pages/academico: MatriculaFluxo.tsx, matriculas.css

## Alterados só pelas correções
README.md; os demais arquivos do pacote.

## Depois de extrair
Na pasta backend: `npx knex migrate:latest`. Sem isso, a tela da matrícula dá erro.
