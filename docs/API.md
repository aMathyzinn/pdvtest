# API v1

Todas as rotas abaixo estão sob `/api/v1`. Erros têm `{ "error": { "code": "...", "message": "..." } }`. Respostas da API usam `Cache-Control: no-store`.

- `GET /health` verifica a conexão com o SQLite.
- `POST /session` recebe `username` e `password` em JSON, emite o cookie HttpOnly e retorna `user` e `csrf`. Credenciais inválidas geram 401. Limite de tentativas gera 429.
- `GET /session` retorna usuário atual e token CSRF. Sessão ausente ou expirada gera 401.
- `DELETE /session` recebe `{}` e exige `X-CSRF-Token`. Revoga a sessão atual.
- `GET /menu` exige sessão e retorna `settings`, `categories`, `products` ativos, `addons` ativos e `productAddons`.
- `GET /admin/products` exige administrador e inclui itens indisponíveis. Operador recebe 403.

- `GET /orders?scope=open|kitchen|history` lista comandas. Em comandas abertas e histórico, use `before` com o cursor recebido em `nextBefore`.
- `GET /orders/:id` retorna a comanda, unidades, total, saldo, parcelas e versões. `GET /orders/:id/events` retorna o histórico auditável.
- `POST /orders` recebe `items` com uma entrada por unidade. Cada entrada admite `productId`, `addonIds`, `modifierIds` e `note`. A identificação admite `customerId`, `customerName`, `tableLabel` e `takeaway`.
- `POST /orders/:id/actions` recebe `version` e `action`. As ações são `append`, `identity`, `edit`, `kitchen`, `pay`, `refund`, `cancelItem`, `cancel` e `close`. Em `pay`, envie `payments` com `method`, `amountCents` e `tenderedCents` para dinheiro. Cancelamento e estorno exigem administrador e justificativa.
- Os dois POST de comandas exigem `Idempotency-Key`. Reenvie a mesma chave e o mesmo JSON ao repetir um envio sem confirmação. A API devolve a comanda atual sem reaplicar a operação. A mesma chave com outro conteúdo, uma versão incompatível ou um preço alterado quando o pedido informa o preço esperado gera 409. A nova ação `discount` exige administrador, `amountCents` e justificativa.
- `GET /customers?q=...` e `POST /customers` com `name` consultam e cadastram clientes recorrentes. O cadastro retorna um registro de mesmo nome exato se ele já existir.
- `PUT /admin/products/:id/modifiers` recebe `names` e configura as remoções disponíveis no produto. `GET /menu` inclui `modifiers` ativos.

- `GET /cash/status` retorna o caixa aberto e a data comercial. `GET /cash/sessions` lista sessões, com paginação por `before`. Detalhes e CSV ficam em `/cash/sessions/:id` e `/cash/sessions/:id/export.csv`.
- `POST /cash/actions` exige chave idempotente. Ações `open` com `openingCents`, `move` com `sessionId`, `kind`, `description` e `amountCents`, e `close` com `sessionId`, `expectedCents` e `countedCents`. Se o esperado mudar depois da contagem, a API retorna 409 para revisão.
- As ações `pay` e `refund` em comandas exigem `cashSessionId` igual ao caixa atualmente aberto.
- `GET /admin/expense-categories` lista categorias. `POST /admin/expenses` registra categoria, valor, data, descrição e forma de pagamento. Use `fromDrawer` e `sessionId` para vincular o lançamento ao turno. Exige chave idempotente.
- `GET /admin/reports` aceita `period=today|yesterday|week|month|year|custom`; o período personalizado exige `from` e `to` no formato AAAA-MM-DD. O financeiro e as vendas são exportados em `/admin/reports/financial.csv` e `/admin/reports/sales.csv` usando os mesmos filtros.

- `GET /admin/config`, `POST /admin/catalog/:kind` e `POST /admin/user-accounts` consultam e editam cadastros. Os tipos de catálogo são `product`, `category`, `addon` e `brand`. `POST /admin/assets/:kind` recebe JPEG ou PNG em base64 e limita a mídia a 400 KB.
- `GET /admin/stock` retorna ingredientes, fichas, saldos, alertas e histórico recente. `POST /admin/stock` aceita `ingredient`, `supplier`, `recipe`, `move` e `policy` com `Idempotency-Key`. `quantityMilli` usa milésimos da unidade cadastrada.
- `GET /admin/backups` lista as cópias. `POST /admin/backups` gera uma cópia válida. `GET /admin/backups/:name` baixa o arquivo. A restauração é local por CLI para um caminho novo.

Preços usam a chave `priceCents`. Os métodos de escrita exigem JSON e rejeitam origens diferentes da configurada quando o navegador envia o cabeçalho Origin.
