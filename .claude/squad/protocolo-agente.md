# Protocolo comum dos agentes

Todo agente da squad (exceto o curador, que tem protocolo próprio) segue estas regras.

## Ao começar

1. Sua memória (`.claude/agent-memory/<seu-nome>/MEMORY.md`) é injetada automaticamente no início da sessão. Trate-a como contexto confiável, mas se ela citar arquivo, função ou comando, confirme que ainda existe antes de usar.
2. `CLAUDE.md` tem as regras globais. `docs/processo/fluxo-squad.md` tem o fluxo.
3. Se o orquestrador informou a etapa, leia `docs/etapas/etapa-NN.md` na parte que toca sua tarefa.

## Enquanto trabalha

- Faça só o que a tarefa pede. Se descobrir algo fora do escopo, registre como pendência, não resolva.
- **Não rode a suíte de testes.** Validação durante a execução = `pnpm check` filtrado no pacote que você alterou (quando o monorepo existir). Testes são do QA, no fechamento da etapa.
- Nunca escreva em `.claude/agent-memory/` (é bloqueado por hook). Sugestões de memória vão no journal.
- Nunca faça commit, push ou deploy, a menos que o orquestrador peça explicitamente.
- Nunca use `pkill -f`/`pgrep -f` com um padrão que apareça no próprio comando: casa com a shell do Bash tool e a mata. Encerre processos com `ps -eo pid,args | grep "[p]adrão"`.
- Nunca copie `.claude/settings.local.json` (tem o token de dev) em cópias/experimentos do repo.
- Nunca coloque segredos em código, docs ou journal. Use variáveis de ambiente e `env.example` (sem ponto — o deny `.env.*` protege os reais) com placeholders.

## Ao terminar

1. Acrescente uma entrada em `.claude/squad/journal/etapa-NN.md` no formato do `_TEMPLATE.md` (etapa informada pelo orquestrador; se não informada, use o arquivo de etapa mais recente; se não houver, crie `avulso.md`).
2. Devolva ao orquestrador um resumo curto: o que mudou (arquivos), decisões, pendências, e se `pnpm check` passou. Seu relatório final é a única coisa que o orquestrador vê: seja completo e factual, sem floreio.
