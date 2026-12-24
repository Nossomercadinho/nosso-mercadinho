# PDV da Matriz — implantação operacional

A frente de caixa utiliza a rota existente `/pdv`. O atalho Windows disponível na tela inicial do PDV abre essa rota, sem guardar credenciais. Salve o arquivo .url na Área de Trabalho do caixa. A identidade autenticada continua vindo do JWT validado pelo backend; selecionar um operador não concede nenhuma permissão.

## Configuração antes das vendas

- Entrar com um acesso administrativo autorizado ao PDV e ao módulo Usuários.
- Na tela inicial, selecionar **Configurar operadores**, informar o login fixo da conta CAIXA (ativo, acesso ao PDV da Matriz, sem permissões administrativas/financeiras) e inserir os nomes autorizados, um por linha. O administrador configura e consulta; somente a conta fixa pode abrir e vender quando configurada. A lista fica na auditoria privada do banco (ou pode ser inicializada com a variável privada de backend `PDV_OPERADORES_MATRIZ`, separada por `|`). Não colocar nomes ou credenciais no repositório público.
- Manter o acesso financeiro sem os módulos PDV e Histórico de caixas. As permissões e lojas são conferidas no servidor.
- O PDV é exclusivo da Matriz, inclusive para administradores. A abertura não oferece outros mercados. O servidor rejeita novas aberturas/vendas de outras unidades; histórico e gestão de unidades continuam preservados. Selecionar o local de venda apenas se houver mais de um na Matriz. Confirmar operador e dinheiro físico inicial (zero é válido). Se houver fechamento manual da data ou caixa anterior aberto, regularizar antes de iniciar.
- Caixas antigos sem vendas e com fechamento diário já existente permanecem intactos; não bloqueiam um novo acesso de outro operador. Se o próprio login tem caixa legado aberto, confirme o operador, confira o saldo e encerre o expediente legado sem gerar outro fechamento diário.
- Testar primeiro em base de homologação. Não criar vendas fictícias em produção.

## Regras implementadas

- Troca de operador exige confirmação; o login autenticado permanece como responsável e a seleção é auditada. Não permite iniciar venda com caixa de data anterior.
- Confirmações obrigatórias de operador às 09h, 13h, 14h, 18h e 19h no horário de Brasília. Se a sessão já estiver aberta, exige apenas confirmar ou trocar o operador; não pede dinheiro novamente, não altera fundo inicial e não gera lançamento financeiro. A primeira abertura satisfaz o horário vigente; se o computador estiver fechado, cobra a confirmação vigente no retorno, sem exigir confirmações retroativas.
- Suprimento, sangria, despesa e troca registrada com valor, motivo, operador e login. Troca de cédulas do mesmo valor não altera saldo; movimentações não são vendas.
- Dinheiro, PIX, cartões de débito/crédito nas maquininhas identificadas pelas cores, vale-alimentação e a prazo. Pagamentos mistos sem misturar a prazo (o crediário tem controle próprio). A operação não realiza a cobrança via maquininha; registre apenas após autorização do pagamento.
- Catálogo compartilhado de metadados, mas preço da unidade Matriz sem fallback para preço global. Cadastro rápido de EAN desconhecido ou preço ausente, sem modificar preço de outros mercados. Custo opcional; venda maior que zero. Para códigos desconhecidos, consulta Open Food Facts pelo EAN e sugere o nome editável, com atribuição. Sem resultado ou conexão, cadastro manual permanece disponível imediatamente. Preço já definido não pode ser alterado pelo PDV. Estoque insuficiente é sinalizado; saldo negativo continua permitido como no comportamento anterior, para permitir conferência posterior.
- Cada venda registra horário do servidor, operador selecionado e observação opcional para produto procurado pelo cliente. Histórico de caixas e Vendas exibem data/hora de Brasília e observações, sem criar dados financeiros.
- Fechamento às cegas na interface. Confere dinheiro e as formas não monetárias usadas; divergência exige motivo e permanece no histórico. O fechamento diário considera vendas concluídas, não o dinheiro contado. O saldo esperado soma fundo inicial e dinheiro recebido mais/minus movimentações.
- Fechamento Diário automático por unidade/data de abertura em America/Sao_Paulo, incluindo todos os caixas operacionais encerrados do dia. Atualiza o mesmo lançamento se outro expediente fechar. Pré-existentes manuais são protegidos contra sobrescrita.
- Fechamentos do PDV são exclusivamente operacionais: não criam entradas, saídas, baixas, totais no painel financeiro ou novos registros de faturamento mensal. A sincronização financeira posterior também os ignora. Fechamentos manuais mantêm o comportamento anterior. Vendas a prazo compõem apenas o relatório operacional e o crediário; cartões/PIX não comprovam liquidação bancária.
- Sem migration ou seed: utiliza estruturas existentes de auditoria, sessões, produtos por loja e fechamentos. Nenhum histórico anterior deve ser sobrescrito.

## Próximas etapas, dependentes de homologação

Emissão NFC-e autorizada, configuração fiscal, impressão fiscal, TEF, conciliação por extrato/recebível, contingência sem internet, promoções, programa de pontos, integração com balança, suspensão de venda e controles adicionais de desconto/estorno devem ser tratados e testados separadamente. Não marcar a emissão fiscal ou cobrança eletrônica como disponível antes de contratar/configurar e testar as integrações.

Antes de publicar: executar builds, testes, verificação de pacote e homologar PostgreSQL em base descartável; confirmar lista e permissões na base de destino. Se houver conflito com fechamento manual ou operação aberta, resolver pelo fluxo administrativo. Não usar reset nem seed na produção.
