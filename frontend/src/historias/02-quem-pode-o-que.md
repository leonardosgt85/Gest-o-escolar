---
titulo: Quem pode fazer o quê
capitulo: 2
quem: Direção ou administrador
resumo: Perfis de acesso, módulos e e-mail, as três telas que preparam o sistema para a equipe.
---
*A Tayane já tem o acesso dela. A diretora quer entender por que ela vê algumas telas e outras não, e o que mais precisa estar pronto para a equipe trabalhar.*

As três telas ficam em **Administração**. Pense assim: o **módulo** abre a porta, o **perfil** diz quem entra e o **e-mail** leva os recados às famílias.

## Perfis de acesso

O perfil é um conjunto de permissões. Em vez de configurar pessoa por pessoa, a direção configura o perfil uma vez e escolhe esse perfil no cadastro de cada usuário. Se o perfil muda, muda para todos que o usam.

1. Abra o perfil
   Em **Administração › Perfis de acesso**, clique na linha do perfil e depois em **Editar**. A coluna **Usuários** mostra quantas pessoas ele afeta.
   ![Lista de perfis de acesso com o botão Editar e a linha Secretaria marcados](/historias/cap2/1-perfis.jpg)
2. Escolha o que cada um pode fazer
   As permissões ficam em abas, uma para cada módulo: **Gerencial**, **Gestão Acadêmica** e **Financeiro**. Em azul está o que é permitido e, em vermelho, o que é negado. Ao terminar, clique em **Gravar**.
   ![Permissões do perfil Secretaria na aba Gestão Acadêmica](/historias/cap2/2-permissoes.jpg)

**O que significa cada opção:**

- **Não Acessa**: a tela nem aparece no menu.
- **Apenas Consulta**: a pessoa vê, mas não altera.
- **Manutenção**: a pessoa vê e altera.
- **Sim ou Não**: libera ou nega uma ação específica, como excluir aluno.
- **Apenas Adiciona**: cadastra aluno novo, mas não muda os que já existem. **Adiciona e Altera** faz os dois.

**Quem registra pagamento na escola:** a permissão **Cobranças: registrar e cancelar parcela recebida na escola** libera os botões **Recebido na escola** e **Tem comprovante**. Marque **Sim** só para quem lida com dinheiro, porque o registro libera a matrícula na hora e fica com o nome de quem fez.

**Horários de acesso:** na outra aba do perfil, a direção pode limitar os dias e as horas de uso, no horário de Cuiabá. Em branco, o acesso fica liberado o dia todo. O limite não vale para administradores.

**Precisa de um perfil parecido com outro?** Selecione o perfil e clique em **Duplicar Permissão**. Depois mude o nome e ajuste só o que for diferente.

**É só uma pessoa que precisa de algo a mais?** Não mude o perfil. Abra o cadastro dela em **Usuários** e use a aba **Permissões extras**.

> O professor não precisa de permissão para o Diário de Classe. Basta marcar "É professor?" no cadastro dele e colocá-lo nas turmas, como no capítulo 3. Ele só vê as turmas dele. O capítulo 7 é para ele.

## Módulos

Os módulos são as grandes áreas do sistema. Desligar um módulo esconde a área inteira **para todos**, até para quem tem permissão no perfil.

- **Gerencial** é essencial e não pode ser desligado.
- **Gestão Acadêmica** reúne alunos, matrículas, diário e calendário. Deixe sempre ligada: sem ela, a secretaria e os professores param.
- **Financeiro** mostra os recebimentos, a inadimplência e o repasse da Kedu, com os valores da escola inteira. Só vê quem tem a permissão **Relatórios da Kedu** no perfil.
- **Kanban** e **Gerenciamento Administrativo** aparecem como "Em breve" e ainda não têm telas.

Só administradores ligam ou desligam módulos. Depois da mudança, peça à equipe para sair e entrar de novo, para o menu se atualizar.

## E-mail

É o endereço que o sistema usa para enviar às famílias os **links de rematrícula**. Sem essa configuração, o envio não funciona. Ela é feita uma vez só, de preferência com quem cuida da informática.

1. Escolha o provedor
   Clique no serviço que a escola usa, como o Gmail. A tela mostra o passo a passo de cada um.
2. Preencha os dados de acesso
   Informe o usuário, a senha ou chave, e o nome e o e-mail do remetente, que é o que a família vai ver. No Gmail, use uma **senha de app**, não a senha normal da conta.
3. Clique em Salvar e envie um teste
   Mande o e-mail de teste para você mesmo. Só avise as famílias depois que ele chegar, e confira se não caiu no spam.

> A senha do e-mail não volta a aparecer na tela. Para trocá-la, digite a nova. Para manter a atual, deixe o campo em branco.

## Alguém não vê uma tela?

Confira nesta ordem:

1. O módulo está ligado?
2. O usuário está **Ativo** e com o perfil certo?
3. O perfil libera essa tela?
4. O perfil tem horário de acesso, e a pessoa está fora dele?
