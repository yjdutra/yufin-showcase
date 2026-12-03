# Memória — orquestrador

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Preferência de comunicação: instruções curtas, um passo por vez ("rode X; vai aparecer Y; faça Z"), comando único quando possível. (2026-09-30)
- Decisão de produto (2026-09-30): segurança mínima suficiente; subagentes de segurança não devem propor 2FA nem endurecimento extra; só crítico/alto bloqueiam. (2026-09-30)
- Entrada de dados é pelo chat do Claude Code (ex. "atualiza o YuFin com..."): sem upload pela web nem celular; a visualização prioriza a web no desktop. (2026-10-01)
- Classificar por ENTIDADE com apelido, para planejar gastos; Pix no crédito é caso central (o custo dele é relatório central). (2026-10-01)
- Caixinha Nubank é a reserva (com meta); metas por categoria E por entidade; integração automática via MeuPluggy já entregue (etapa 05, ADR 0017); plano/metas na web são só leitura, edição pelo chat. (2026-10-01)
- "Lembrar para os parecidos" vem marcado por padrão no chip de categoria (decisão de UX). (2026-10-01)
- Instruções sobre UI de terceiros (painel da Pluggy): só o confirmado (doc oficial ou print), pedir print cedo, um passo por vez, nunca inventar nome de botão. (2026-10-01)

## Convenções descobertas

- Exemplos em docs, skills, journal e testes nunca usam valores, saldos, nomes ou descrições reais dos extratos (o cybersecurity achou saldo e valor reais em docs na etapa 03): só fictícios; lembrar os agentes no briefing. (2026-10-01)
- Importar extratos pelo MCP de prod exige transcrever o arquivo inteiro na chamada: 1 arquivo por chamada nos grandes e conferir com script local (`parseStatement` do domain: entries/sumCents por arquivo) contra o retorno da tool. (2026-10-01)
- Extratos reais ficam em `docs/extratos/` (ignorado no git e no Docker); formatos descritos na memória do backend e do especialista-financeiro. (2026-10-01)
- Pluggy, fluxo real: meu.pluggy.ai conecta o Nubank; dashboard.pluggy.ai > Aplicações > linha da aplicação > ▷ (Demo) > "+ Conectar Conta" > conector MeuPluggy (NÃO "Nubank": dá erro de conta de teste); o Item ID fica na URL (`?itemId=`). Comandos: `pnpm pluggy:setup` e depois `pnpm prod:setup pluggy`, depois do deploy. (2026-10-01)
- Agregado real também é dado real (contagens de lançamentos, composição de investimentos): só proporções em docs, comentários e journal; cybersecurity pegou de novo na etapa 05 (E5-B1). (2026-10-01)

## Armadilhas conhecidas

- O hook guard-memory bloqueia Bash que contenha "agent-memory" junto com `>`, `mv`, `cp` etc. Para testar hooks, gravar o script com Write e rodar só o caminho dele. (2026-09-30)
- `pgrep -f`/`pkill -f` com padrão presente no próprio comando mata a shell do Bash (exit 144): usar `ps -eo pid,args | grep "[p]adrão"` ou matar pelo PID (`$!`). Vale para todos os agentes. (2026-09-30)
- O classificador de permissões nega Bash que toca `.env*` ou `settings.json`: usar Write/Edit. (2026-09-30)
- O classificador também bloqueia para o agente `railway config apply` e a gravação de segredos no Railway: quem executa é o mantenedor (dar comando único). (2026-10-01)
- Railway: `railway.json` não foi aplicado no 1º deploy; a config vive em `.railway/railway.ts` (IaC) com variáveis `preserve()`. Nunca rodar `railway variable list` sem filtro (vaza a senha do Postgres na transcrição). (2026-10-01)
- Claude Code tem MCPs `yufin` (prod, escopo de usuário) e `yufin-dev` (projeto, só conecta com `pnpm dev` no ar, token `YUFIN_DEV_TOKEN`); mudar config de MCP ou token exige reiniciar o Claude Code. (2026-10-01)
- TS 7 global quebra o LSP (sem tsserver): LSP usa TS 6.0.3 + typescript-language-server via nvm, linkados em `~/.local/bin`. (2026-09-30)
- Ao rodar experimentos em cópia do repo, não copiar `.claude/settings.local.json` (token). (2026-09-30)
- Agentes paralelos editando `apps/api` derrubam o `pnpm check`/e2e de outro: repetir antes de culpar o código. Também derrubam e2e: `vite build` concorrente (404 de `sw.js`), porta e `pkill` amplo; o ui-ux matou `main.ts` de e2e alheio. Ao subir servidor próprio, guardar o `$!` e matar só ele; evitar revisão visual e `test:etapa` ao mesmo tempo. (2026-10-01)

- Plano de etapa (`docs/etapas/`), descrição de tool MCP e briefing também são "docs": só exemplos fictícios, mesmo quando o plano nasce de conversa sobre dados reais (tetos, metas, nomes de entidade). Já vazou na etapa 04 (E4-B1). (2026-10-01)
- O e2e do Playwright pode deixar `node ../api/src/main.ts` órfãos (NODE_ENV=test, porta aleatória) após o fechamento: conferir com `ps -eo pid,args | grep "[m]ain.ts"` e matar pelo PID. (2026-10-01)
- Diagnostics do LSP/VSCode ficam obsoletos durante trabalho paralelo; `pnpm check` é a fonte de verdade. (2026-10-01)

## Decisões vigentes

- Token de dev exposto ou suspeito: rotacionar por script que grava sem exibir. (2026-09-30)
- `ALLOWED_HOSTS` com ponto final ou `_` é recusado no boot (falhar alto > falhar em silêncio). (2026-09-30)
- Em produção já há plano financeiro carregado via MCP (2026-10-01): não recriar nem sobrescrever sem pedido. (2026-10-01)
- "Quanto ainda posso gastar" separa parcelas antigas de compra nova porque parcelas de compras passadas já consomem o teto do mês. (2026-10-01)
