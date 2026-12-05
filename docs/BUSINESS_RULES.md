# Regras comerciais

O seed contém os 14 produtos e seis adicionais oficiais. Hambúrguer extra custa 400 centavos. Cada um dos outros adicionais custa 200. A associação inicial oferece os adicionais aos lanches. As fichas técnicas reais serão configuradas na gestão de estoque.

Cada unidade enviada captura nome e preço do produto e dos adicionais. Os ingredientes removíveis são configuráveis por produto. Editar uma unidade em preparo devolve a unidade à fila, preserva o preço base e os preços dos adicionais mantidos e registra os valores anteriores no histórico.

Preparo e pagamento evoluem independentemente. Recebimentos mistos entram como parcelas de uma operação atômica. Troco é o valor entregue menos a parcela em dinheiro. Cancelamento e estorno exigem administrador e justificativa. A comanda encerra quando os itens ativos são entregues e o saldo é zero. Um estorno de comanda encerrada a reabre para tratar o novo saldo.

Horários persistidos em UTC e relatórios comerciais em America/Sao_Paulo. O relógio e os horários exibidos no terminal seguem o fuso configurado no aparelho, que deve estar em São Paulo.

## Caixa e relatórios

- Vendas do turno usam os itens ativos registrados nele. Recebimentos e estornos entram no turno em que ocorreram, mesmo quando a venda veio de outro turno.
- Dinheiro esperado é saldo inicial mais recebimentos em dinheiro e entradas, menos estornos em dinheiro, saídas e despesas em dinheiro vinculadas. O troco já está descontado no valor da parcela registrada. PIX e cartão não movimentam a gaveta.
- A diferença é dinheiro contado menos dinheiro esperado. O valor pendente do fechamento cobre todas as comandas naquele momento. O resumo fica congelado ao fechar.
- A Gestão usa a data comercial da unidade para vendas, a data efetiva para recebimentos e estornos e a data informada para despesas. O saldo a receber é o saldo atual das comandas com itens no período. Rankings usam unidades ativas e preços capturados.
- Vendas líquidas deduzem itens cancelados e a parte dos estornos que excede o valor cancelado da comanda. A compensação é por comanda, pois os estornos são registrados contra parcelas e não contra itens. Os relatórios usam o estado atual dos itens, então cancelamentos posteriores podem alterar um período histórico. Fechamentos permanecem congelados.
- Compras classificadas como estoque são apresentadas separadamente de despesas operacionais. Custo de produção, lucro bruto e resultado operacional aparecem quando todos os itens ativos do período têm custo capturado. O administrador pode atribuir desconto à comanda com justificativa. Ajustes de desconto afetam as vendas líquidas e o saldo, respeitando o valor já recebido.

## Estoque

A ficha técnica usa a unidade cadastrada no ingrediente, com até três casas decimais. O custo usa centavos por unidade de medida. Ao marcar a unidade como pronta, a transação consome a ficha do produto e dos adicionais, exclui ingredientes associados às remoções e captura o custo. Compras de estoque entram no fluxo como despesa paga, e o resultado por competência usa o custo capturado sem descontá-las uma segunda vez.

Cancelar uma unidade já preparada mantém o consumo. Para registrar reposições, perda ou correções, use movimentações com motivo. Ingredientes consumidos em cancelamentos ficam no histórico de estoque. Os indicadores de margem das vendas consideram unidades ativas e não mensuram automaticamente desperdício fora das fichas. O bloqueio de estoque insuficiente é opcional e verifica a demanda cadastrada das unidades ainda a preparar. Produtos sem ficha técnica podem ser vendidos.
