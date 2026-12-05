# Banco

- `roles` define os perfis. `users` guarda identificador, nome, hash e perfil. `sessions` referencia o usuário e guarda hash do token, CSRF e expiração.
- `settings` guarda marca, imagem de marca, fuso e moeda.
- `categories` agrupa produtos. `products` mantém SKU único, preço em centavos e disponibilidade. `product_images` associa a foto principal. `product_addons` conecta produtos e adicionais.
- `audit_logs` documenta o provisionamento de contas. `migrations` registra migrações aplicadas.

O banco usa tabelas STRICT, FKs, WAL e sincronização FULL. As duas migrações iniciais criam a fundação e registram o cardápio uma vez. A migração 003 adiciona clientes, ingredientes removíveis, comandas, unidades, adicionais e modificadores com snapshots. Pagamentos e estornos têm linhas próprias. `order_status_history` retém a trilha de alterações e `sync_operations` associa cada chave de operação ao usuário, ao hash da requisição e à comanda confirmada.

O preço em centavos de uma venda é apurado pelas unidades ativas e seus adicionais. O saldo usa o total menos o recebido líquido de estornos. SQLite aplica a mutação de negócio, o incremento da versão, a auditoria e a chave idempotente numa única transação.

A migração 004 cria `cash_sessions`, `cash_movements`, `cash_operations`, `expenses` e `expense_categories`. O índice parcial permite apenas uma sessão aberta. Itens vendidos, pagamentos e estornos anteriores à migração mantêm o vínculo de caixa nulo e continuam aparecendo nos relatórios por período. O caixa conserva o resumo de fechamento mesmo se uma comanda sofrer um estorno em outro turno.

A migração 005 adiciona fornecedores, ingredientes, fichas, movimentos, operações idempotentes de estoque e custo histórico por unidade. A 006 adiciona conteúdo binário de mídia administrável e índices. A 007 adiciona desconto corrente e trilha de alterações por comanda. O backup inclui todas essas tabelas. As sementes não presumem fornecedores, compras ou receitas do quiosque.
