# Sincronização diária (MeuPluggy)

O YuFin busca sozinho os lançamentos do Nubank pelo MeuPluggy. Sem as variáveis abaixo, a sincronização fica desligada.

## Ligar

Antes, uma vez, nos painéis da Pluggy (fluxo confirmado em 2026-10-01):

1. Em **meu.pluggy.ai**, conecte o Nubank (Open Finance) e espere voltar sozinho.
2. Em **dashboard.pluggy.ai › Aplicações**, na linha da sua aplicação, clique em **▷**. Abre a Demo dessa aplicação.
3. Clique em **"+ Conectar Conta"** e escolha o conector **MeuPluggy**. Não escolha "Nubank": esse dá o erro "Contas de teste só podem conectar conectores sandbox".
4. Depois de conectar, o **Item ID** aparece na barra de endereço (`?itemId=`). O Client ID e o Client Secret ficam em Aplicações.

Depois, no terminal:

1. `pnpm pluggy:setup` (pede as chaves e grava `.env.pluggy`, fora do git).
2. `pnpm prod:setup pluggy` (grava `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_ID` no Railway; o deploy reinicia sozinho).

Faça depois do deploy do código da etapa. Não precisa de `railway config apply`.

## Horários

07:00, 13:00 e 19:00 (São Paulo), e uma vez 2 minutos depois de o serviço subir, se a última tiver mais de 8 h. Também dá para rodar na hora: botão "Atualizar agora" na home ou "atualiza" no Claude.

## Ver o status

Na home ("Atualizado automaticamente às hh:mm") ou pelo Claude (`get_sync_status`). Se falhar, aparece uma faixa de erro.

## Renovar o consentimento

Quando a faixa disser que a conexão expirou: entre em meu.pluggy.ai, renove a autorização do Nubank e clique em "Atualizar agora". Se o item mudar, rode de novo os dois passos de "Ligar".

## Desligar

Remova as três variáveis no Railway (painel, ou `railway variable delete PLUGGY_CLIENT_ID --service yufin`, e o mesmo para `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_ID`). O serviço reinicia com a sincronização desligada; os dados já importados ficam.
