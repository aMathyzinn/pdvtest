# Paulinho Lanches

PDV local para o quiosque Paulinho Lanches. O sistema integra atendimento, comandas simultâneas, cozinha, histórico, pagamentos, caixa, despesas, relatórios, estoque e backups. Gestão, estoque e configurações exigem perfil administrativo. O servidor fica no computador do quiosque e os terminais o acessam pela rede local.

## Começar

Com Node.js 24 LTS (24.15 ou superior), na raiz do projeto:

```sh
npm ci
npm run init
npm start
```

Antes de entrar, crie sua conta administrativa seguindo [Instalação e acesso pelo tablet](docs/DEPLOYMENT.md). O endereço local padrão é http://127.0.0.1:3000.

Use `npm run dev` para reinício automático durante desenvolvimento. Abra o caixa antes de registrar um pagamento. Cadastre as fichas técnicas reais em Estoque para ativar as estimativas de custo. Use `npm run build` e `npm run start:prod` para servir os arquivos minificados.

## Validação

Execute `npm test`. [Testes e desempenho](docs/TESTING.md) traz a configuração para incluir o teste visual e funcional no Chromium.

## Documentação

- [Arquitetura](docs/ARCHITECTURE.md)
- [Regras comerciais](docs/BUSINESS_RULES.md)
- [Navegador legado](docs/LEGACY_BROWSER.md)
- [Banco](docs/DATABASE.md)
- [API](docs/API.md)
- [Identidade visual](docs/DESIGN_SYSTEM.md)
