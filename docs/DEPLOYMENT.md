# Instalação e acesso pelo tablet

## Publicação portátil

Na Vercel o comando é `npm run build:portable` e a saída é `dist/portable`. O build inclui o cardápio, as migrações e o motor SQLite em JavaScript. Login, pedidos, preparo, pagamentos, configurações e relatórios executam no navegador. As gravações confirmadas ficam em `localStorage`, com transações de IndexedDB coordenando as abas do mesmo perfil. O site não requer variáveis de ambiente.

Exporte o banco em Configurações → Backups antes de trocar de domínio, apagar os dados do site ou mudar de aparelho. Para restaurar sobre um caixa existente, entre como administrador. Após a restauração, entre com uma conta presente no backup. Guarde o arquivo em um local privado, pois contém os registros do estabelecimento.

As instruções seguintes descrevem a instalação com servidor compartilhado na rede do quiosque.

## Criar a primeira conta

Execute na raiz após `npm ci`. Escolha uma senha exclusiva com 12 a 200 caracteres. O provisionamento é feito no computador servidor.

PowerShell:

```powershell
$credential = Read-Host 'Senha da conta' -AsSecureString
$env:PL_NEW_PASSWORD = [System.Net.NetworkCredential]::new('', $credential).Password
try { npm run init -- user administrador "Administração" admin }
finally { Remove-Item Env:PL_NEW_PASSWORD }
```

Bash:

```bash
read -rs -p 'Senha da conta: ' PL_NEW_PASSWORD
echo
export PL_NEW_PASSWORD
npm run init -- user administrador "Administração" admin
unset PL_NEW_PASSWORD
```

Use o papel `operator` para as contas de atendimento. Cada operador deve usar seu próprio login.

## Configurar a rede

1. Copie `.env.example` para `.env`. Para a primeira verificação no computador, mantenha `HOST=127.0.0.1`.
2. Para acessar pelo tablet, conecte o computador e o tablet à rede privada do quiosque. Descubra o IPv4 do computador com `ipconfig` no Windows ou `ip -4 addr` no Linux.
3. Defina `HOST` como esse IPv4 e ajuste `PUBLIC_ORIGIN` para o endereço completo, por exemplo `http://192.168.1.10:3000`. Reserve o IP no roteador se ele variar.
4. Libere TCP 3000 no firewall para a rede privada do quiosque. Mantenha a porta fora dos encaminhamentos do roteador e da rede de convidados.
5. Rode `npm start`. Abra o valor de `PUBLIC_ORIGIN` no navegador do tablet. Mantenha o computador servidor ligado.

HTTP transmite credenciais e dados sem criptografia. Use apenas em rede privada confiável se o navegador exigir esse transporte. `COOKIE_SECURE=1` exige HTTPS no navegador e deve ser usado quando a instância for servida por um proxy TLS compatível na mesma origem.

## Executar a versão minificada

Rode `npm run build` e depois `npm run start:prod`. O banco fica em `data/paulinho.sqlite` por padrão, fora dos arquivos servidos.

Valide o fluxo de atendimento, cozinha e pagamentos antes de usar o tablet no balcão. Abra uma sessão na tela Caixa antes de registrar pagamentos ou estornos. Use Gestão com uma conta administrativa para lançar despesas e emitir relatórios. O caixa aceita uma sessão aberta por vez. O servidor verifica a necessidade de backup na inicialização e no máximo a cada hora enquanto estiver em execução. O intervalo padrão entre cópias é de 24 horas. As 14 cópias mais recentes ficam em `backups/`. Configure `BACKUP_DIR` e `BACKUP_INTERVAL_HOURS` em `.env` se necessário.

## Backup e recuperação

- Na interface, abra Configurações → Backups para gerar e baixar uma cópia. Pelo terminal, execute `npm run backup`.
- Valide uma cópia com `npm run verify-backup -- caminho/arquivo.sqlite`. As imagens enviadas pela gestão fazem parte do banco. Mantenha também o código e o arquivo `.env` separado em local protegido.
- Em outro computador, prepare o projeto e execute `npm run restore -- caminho/arquivo.sqlite data/recuperado.sqlite`. O destino precisa ser novo. A restauração verifica a integridade, revoga sessões antigas e preserva as contas, operações e imagens.
- Aponte `DB_PATH` para `data/recuperado.sqlite`, inicie o servidor, entre com uma conta existente e confira cardápio, histórico e caixa. Preserve o arquivo original até validar o novo ambiente.

O Galaxy Tab E precisa de uma rodada de validação presencial para liberação no balcão. Confirme a data e o fuso, Wi-Fi, login, toque, carrinho, pagamento, perda temporária de conexão e reconexão. Substitua as fotos ilustrativas se houver fotos reais e configure as receitas antes de usar estimativas de custo.
