# Testes e desempenho

`npm run test:portable` gera o site estático e testa o primeiro acesso, venda, preparo, recebimento, estorno, fechamento, recarga, restauração e falha de armazenamento em perfis temporários de Chrome. Use `CHROME_PATH` para indicar outro executável Chromium. O teste bloqueia as requisições à API.

`npm test` executa testes em um SQLite temporário. Para incluir o teste com toque, defina `PLAYWRIGHT_CHROMIUM_EXECUTABLE` com o caminho do Chromium ou Chrome instalado. Opcionalmente, defina `PL_TEST_SCREENSHOTS` com o caminho de uma pasta existente para salvar capturas do tablet e do celular.

O teste de navegador cobre login, categorias, adição por toque, total de R$ 35,00, persistência do rascunho após recarga, centralização da marca e ausência de rolagem horizontal em viewport móvel.

Resultados da Fase 1 no ambiente Windows: cinco testes passaram com Chrome moderno em 1280 × 800 e 390 × 844. O SQLite retornou `integrity_check = ok`. Acorn validou o ES5 no código-fonte e no bundle minificado.

Arquivos de produção, tamanhos sem compressão de transferência: HTML 2.241 B, CSS 4.013 B, JS 5.539 B, total 11.793 B. O catálogo tem 14 JPEG de 400 × 300, somando 173.042 B, cada um abaixo de 18 KB.

## Fase 2

A suíte cobre os três totais de referência, personalização por unidade, preços históricos, pagamento parcial e misto, troco, estados independentes, cancelamento, estorno, concorrência e reenvios. O teste no Chrome simula a perda da resposta depois da gravação e repete a operação após recarregar a página. Também percorre cozinha, entrega, encerramento e histórico.

Build da Fase 2 sem compressão: HTML 3.721 B, CSS 6.620 B e JavaScript 25.346 B, total 35.687 B. O teste de toque e os tempos de operação no Galaxy Tab E físico permanecem pendentes.

## Fase 3

O teste de integração concilia dinheiro, PIX, cartão, troco, despesas, suprimento, sangria e estorno entre turnos. Valida um fechamento congelado, rejeição de caixa obsoleto, reenvio de abertura, movimentação e fechamento, permissões, fuso comercial e CSV. O teste de toque também abre e fecha o caixa com diferença de R$ 1,00 e registra uma despesa como administrador na tela de Gestão móvel. Os 11 testes passaram com Chrome moderno. Build sem compressão: HTML 4.054 B, CSS 7.896 B, JavaScript de atendimento e comandas 25.728 B e JavaScript de Caixa/Gestão 11.253 B. Total 48.931 B, excluindo imagens.

## Validação final

- **12 testes passaram** com Chrome em Windows. A suíte verifica os seis cenários financeiros de referência, preferências por unidade, estornos, concorrência, estoque por preparo, descontos, caixa, CSV, permissão, fotos administráveis e restauração.
- O navegador moderno rodou a 1280 × 800 e 390 × 844 com toque emulado. O teste de fila simulou resposta perdida após persistência e dois novos pedidos com a conexão desligada. Após reconectar, ambos foram enviados em ordem. Um teste de processo separado reiniciou o servidor no build de produção e confirmou que reenviar a operação devolveu a mesma comanda.
- O banco inicial retornou `integrity_check = ok` e nenhuma violação de chave estrangeira. Um backup local foi gerado e validado. A suíte restaurou uma cópia em SQLite separado e conferiu pedidos, mídia, estoque e chaves idempotentes. `npm audit` retornou zero vulnerabilidades conhecidas no momento da checagem.
- Acorn analisa a sintaxe ES5 de todos os scripts do cliente. O build final sem compressão soma **54.332 B** para HTML, CSS e JavaScript usados no fluxo inicial. Os scripts centrais do atendimento somam 30.355 B. O módulo administrativo, carregado sob demanda, tem 11.573 B. As 14 fotos iniciais somam 173.042 B.
- No Chrome local em Windows, clique até a alteração do total no DOM levou 1,10 ms na última medição. Clique até confirmação de um pedido levou 384,10 ms com 350 ms de atraso artificial na requisição. São medições instrumentadas no DOM e não medem pintura, operação humana ou tempo no SM-T560. Para repetir, defina `PL_TEST_PERFORMANCE=1` com o executável do Chrome configurado.

O fluxo de balcão redesenhado foi exercitado no Chrome com toque emulado, incluindo o painel lateral e central, a retomada de uma seleção após recarregar e o acréscimo de um lanche a uma comanda em preparo enquanto outro pedido estava em montagem.

O Galaxy Tab E não estava conectado. Falta conferir no aparelho o navegador efetivamente instalado, dimensões CSS, renderização, resposta ao toque, sessão, reconexão, cache e TLS. Os comandos de instalação Linux usam as mesmas APIs Node e Express, e a execução desta rodada ocorreu em Windows.

O teste de recuperação local recarrega o PDV offline no Chrome com o Service Worker já instalado, confere a cópia do cardápio e da fila, registra um pedido sem gravar no SQLite durante a queda e confirma o envio após a sessão voltar. O teste também verifica que o cache não contém a senha, o CSRF ou os registros de pagamento.
