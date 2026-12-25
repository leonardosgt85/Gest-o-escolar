# Atualização do CSM: correções, cobrança Kedu (sandbox) e histórico escolar

Extraia por cima da raiz do projeto. Funciona com ou sem o pacote de correções anterior.

## Novos
| Arquivo | Função |
|---|---|
| backend/migrations/019_cobrancas.js | Cria 3 tabelas |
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

## Documentos obrigatórios e dispensa com senha
backend: migrations/020_dispensa_documentos.js (novo; acrescenta uma coluna em matriculas), src/services/matriculasService.js, src/services/alunoRelatorioService.js, src/routes/matriculas.js
frontend: src/lib/matriculas.ts, src/pages/academico/MatriculaFluxo.tsx, src/historias/04-a-primeira-matricula.md, public/historias/cap4/4-documentos.jpg

## Histórico escolar com leitura por IA (OpenAI)
Novos:
| Arquivo | Função |
|---|---|
| backend/migrations/021_historico_escolar.js | Cria 5 tabelas e uma coluna em matriculas |
| backend/src/integracoes/openai/ (3 arquivos) | Tudo que fala com a OpenAI |
| backend/src/services/historicoService.js | Leitura, conferência, correção e grade do PDF |
| backend/src/routes/historico.js | Rotas da tela |
| backend/scripts/verificar-openai.js | Confere a chave sem gastar crédito |
| frontend/src/pages/academico/HistoricoEscolar.tsx e historico.css | Tela de conferência |

Alterados:
backend: .env.example, src/config.js, src/app.js, src/routes/matriculas.js, src/routes/relatorios.js, src/services/matriculasService.js, src/services/documentosAlunoService.js
frontend/src: App.tsx, lib/matriculas.ts, pages/academico/ (AlunoMatriculas, MatriculaFluxo, RelatorioDocumentos).tsx

Documentos do aluno: histórico do Ensino Fundamental (1º ao 9º ano) e do Ensino Médio (1ª à 3ª série), com o mesmo desenho.

Regras: a IA só gera rascunho; grava quem confere; quem valida a matrícula reconfere (sem isso não efetiva); corrigir ou excluir um ano pede motivo e senha.

## Alterados só pelas correções
README.md; os demais arquivos do pacote.

## Depois de extrair
Na pasta frontend: `npm install` (biblioteca do QR Code). Na pasta backend: `npx knex migrate:latest`. Sem isso, a tela da matrícula dá erro.

## Pagamento no link da família (Pix, boleto e cartão)
Novos: backend/migrations/022_pagamento_cartao.js; frontend/src/pages/portal/PagamentoFamilia.tsx
Alterados: backend/src/ (config.js, integracoes/kedu/, services/cobrancasService.js, services/portalService.js, routes/portal.js), backend/scripts/verificar-kedu.js, frontend/src/pages/portal/ (Rematricula.tsx, portal.css)

## Aviso dos 3 links de assinatura (portal da família)
backend/src/services/portalService.js; frontend/src/pages/portal/Rematricula.tsx e portal.css

## Reenvio do link e status de entrega por documento
Novos: backend/src/services/entregaAssinatura.js, backend/tests/entregaAssinatura.test.js. Alterados: autentique.js, matriculasService.js, portalService.js, routes (matriculas, portal).js, lib/matriculas.ts, MatriculaFluxo.tsx, portal/Rematricula.tsx
Sem migração: a entrega (email_events do Autentique) fica em `assinaturas.retorno`. Reenvio do mesmo documento: um a cada 2 minutos, sempre para o contato do envio original.

## Histórico pendente e alerta para todos
Novos: frontend/src/components/AlertaHistorico.tsx e alertaHistorico.css. Alterados: Layout.tsx, MatriculaFluxo.tsx, MatriculaTimeline.tsx, HistoricoEscolar.tsx; backend/src/ config.js, routes/historico.js, services/ (historicoService, matriculasService, portalService).js

## Conferência final e suspensão
Novos: backend/migrations/023_suspensao_matricula.js, backend/src/services/suspensaoService.js, frontend/src/pages/academico/ConferenciaFinal.tsx. Alterados: routes/matriculas.js, matriculasService.js, lib/matriculas.ts, MatriculaFluxo.tsx, matriculas.css

## Calendário da SEDUC lido por IA
Migração `024_calendario_leituras`. Envio opcional ao criar o ano letivo (Turmas e ano letivo) ou em Pedagógico > Calendário Escolar.
Caminho: arquivo → `integracoes/openai/calendario.js` → rascunho → conferência → `calendarioImportacaoService.confirmar` grava dias e bimestres no calendário padrão do ano.
A conta de dias letivos é do sistema, comparada com o total e os meses do documento. Todos os arquivos enviados ficam em `calendario_leituras.conteudo` (banco).
Ao atualizar: o que a escola marcou à mão fica (opção na tela); o que veio do documento anterior é trocado.

## Aprenda com histórias
Capítulo 3 (calendário da SEDUC) e 4 (histórico, cobrança, reconferência e conferência final) atualizados. Capítulo 5 novo: a rematrícula pelo link.
Textos em `frontend/src/historias`, imagens em `frontend/public/historias`. Só dados fictícios nas imagens.

## Contrato com o ano da matrícula
`backend/templates/documentos/contrato_2027.docx`: o ano no texto virou `{{ano}}` (4 lugares). `backend/src/services/documentosService.js` preenche com o ano da matrícula. O contrato de 2027 sai igual ao anterior.

## Link da família também na matrícula nova
Sem migração. O aluno e o responsável (CPF e e-mail) precisam estar cadastrados. O endereço é `/matricula/...` para aluno novo e `/rematricula/...` para quem já é da escola; links antigos continuam valendo.
Enviar o link não transforma mais matrícula nova em rematrícula.

## Rematrícula aproveita os documentos já entregues
Migração `025_documentos_reaproveitados` (coluna `origem_ano`). Rematrícula e retorno copiam da matrícula anterior mais recente; matrícula nova não muda.
Documento com foto do responsável só vem se quem assina for a mesma pessoa. Histórico aproveitado não pede reconferência. O arquivo do ano anterior nunca é alterado.

## Pré-cadastro do aluno novo pelo link
Migração `026_pre_cadastros`. O botão Novo continua igual; o link é a segunda opção (Alunos > Pré-cadastro pelo link).
Ao terminar, o sistema cria aluno, responsável e matrícula e a família segue direto para assinar e pagar; a escola verifica na conferência final.
Só espera a escola quando o aluno parece já existir ou o responsável já está cadastrado com outro e-mail. Depois de criada a matrícula, ou descartado, os dados temporários são apagados.
As regras do cadastro saíram das rotas para `services/cadastroService.js`: o Novo e o link usam as mesmas.
Conferir exige a permissão de incluir aluno; validar exige também alterar alunos e responsáveis.

## Cupons de desconto
Migração `027_cupons`. Tela em Estrutura da escola > Cupons de desconto (permissão `academico.valores`). O cupom entra no pré-cadastro (escolhido pela secretaria no link ou digitado pela família) e vira o desconto da matrícula, com o motivo.
Um uso = uma matrícula não cancelada. Código e porcentagem não mudam depois de criados.

## Recebimento na escola com baixa pendente (migração 028)
- Tabela `recebimentos_escola`: o pagamento recebido na escola é salvo antes de falar com a Kedu e já confirma a 1ª parcela.
- Situações: `aguardando` (baixa a caminho), `concluida`, `verificar` (precisa de alguém), `cancelada`.
- Cobrança em `AWAITING_REGISTRATION` não recebe chamada de baixa. A baixa sai pelo aviso da Kedu, pelo botão Atualizar ou pela rotina de 5 minutos do `server.js`.
- Falhas: novas tentativas em 1, 5, 15, 30 e 60 minutos, até 10; depois vira `verificar`. Sem registro por 48 h, também.
- Antes de repetir uma baixa, o sistema consulta a cobrança para não baixar duas vezes.
- Permissão `academico.recebimentos`.
- Falta validar no sandbox real: mensagem de recusa, prazo de registro e `undoManualPayment`.

## Controle das baixas na Kedu (migração 029)
- Tela Secretaria > Baixas na Kedu (`/academico/baixas-kedu`): situação, motivo, última tentativa e botão Tentar de novo.
- "Validada" só depois que uma consulta à Kedu mostra a parcela paga pela nossa baixa (`validada_em`). Aceita e não confirmada em 10 minutos vira problema.
- Alerta para todos os usuários: baixa com problema (na hora) ou sem validação há mais de 3 horas (`ALERTA_HORAS` em `cobrancasService.js`).
- Todos podem abrir a tela e tentar de novo. Quem não tem Alunos nem Recebimentos não vê valores, comprovante nem as já validadas. Cancelar recebimento continua exigindo a permissão.
- Card do dashboard (futuro): usar `resumoBaixas()`; os números já saem em `GET /api/recebimentos`, campo `resumo`.

## Comprovante do boleto: baixa provisória (migração 030)
- A família envia pelo link (aba Boleto) ou a secretaria anexa em "Tem comprovante" na parcela. O arquivo fica no banco (`comprovantes_pagamento`).
- Vale como pagamento por 2 dias úteis contados da data do pagamento (`PRAZO_DIAS_UTEIS` em `comprovantesService.js`; feriados bancários em `diasUteis.js`).
- A rotina consulta a Kedu a cada 30 minutos. Paga: vira definitiva. Prazo vencido: deixa de valer para efetivar, entra no alerta de todos e pede verificação presencial.
- Verificação: "Pagamento confere" dá mais 2 dias úteis; "Não foi pago" reabre a parcela. As duas exigem escrever o que foi verificado.
- Enquanto há comprovante em análise, a parcela não oferece boleto, Pix, cartão nem "Recebido na escola".
