# Paulinho Lanches

PDV para atendimento, comandas, cozinha, pagamentos, caixa, despesas, relatórios e estoque. Na Vercel, cada navegador mantém os dados do próprio estabelecimento.

## Usar na Vercel

Importe o repositório na Vercel e publique. O `vercel.json` seleciona o build portátil e a pasta `dist/portable`. Abra o endereço do site, informe o nome do estabelecimento, crie a conta administrativa e abra o caixa. O cardápio inicial acompanha a publicação.

Use **Configurações → Backups → Exportar backup** para guardar o banco fora do navegador. No primeiro acesso em outro aparelho, escolha **Restaurar backup do PDV** e entre com a conta do backup. Navegadores, perfis e domínios diferentes têm caixas independentes. Limpar os dados do site remove o banco local. O backup contém as operações confirmadas e os cadastros. Rascunhos e operações ainda na fila pertencem ao navegador de origem.

## Usar o servidor da rede local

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
