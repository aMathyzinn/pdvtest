# Paulinho Lanches

Se houver `ai-context/README.md`, leia primeiro e siga o mapa local. Mantenha `ai-context/` fora do Git. Confirme divergências no código.

- Tela e interação: `docs/DESIGN_SYSTEM.md`, `docs/LEGACY_BROWSER.md` e `apps/pos-legacy/`.
- Rotas e sessão: `docs/API.md` e `server/app.mjs`.
- Persistência e regras: `docs/DATABASE.md`, `docs/BUSINESS_RULES.md` e `server/database/`.
- Execução e testes: `docs/DEPLOYMENT.md` e `docs/TESTING.md`.

Use ES5 no cliente legado e valide origem, entrada e permissões no backend. Valores monetários são centavos inteiros. Novas alterações de esquema entram em migrações versionadas. Proponha um plano antes de implementar e aguarde aprovação conforme o escopo solicitado.
