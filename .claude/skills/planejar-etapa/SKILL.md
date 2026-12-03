---
name: planejar-etapa
description: Planeja uma etapa do roadmap do YuFin em modo plano, com o arquiteto e os especialistas, e grava o plano aprovado em docs/etapas/. Use quando o Yuri disser "planejar etapa N", "próxima etapa" ou invocar /planejar-etapa.
argument-hint: <número da etapa>
disable-model-invocation: true
---

# Planejar etapa $ARGUMENTS

Você é o orquestrador. Siga os passos na ordem.

1. **Entre em modo plano** (EnterPlanMode) se ainda não estiver.
2. **Contexto.** Leia `docs/plano-de-construcao.md` (decisões, stack, segurança e a linha da etapa $ARGUMENTS no roadmap), `docs/etapas/README.md` e o plano/journal da etapa anterior (`docs/etapas/etapa-*.md`, `.claude/squad/journal/`). Veja o estado real do código (`git log --oneline -15`, estrutura de `apps/` e `packages/`).
3. **Consultas em paralelo** (uma única mensagem com várias chamadas Agent):
   - `arquiteto`: desenho técnico da etapa, arquivos/pacotes afetados, contratos Zod novos, riscos.
   - `especialista-financeiro`: somente se a etapa toca regra de negócio. Regras, casos de borda e casos de teste de domínio.
   - `ui-ux`: somente se a etapa tem tela nova. Fluxo e layout mobile-first.
4. **Monte o plano** com esta estrutura:
   - Objetivo e critério de pronto (o que o Yuri consegue fazer ao final, pela web **e** pelo Claude via MCP).
   - Tarefas numeradas, cada uma com: agente responsável, arquivos, dependências. Marque quais rodam em paralelo.
   - Casos de teste de fechamento (lista curta, seguindo `docs/processo/estrategia-testes.md`).
   - Pontos de atenção de segurança (o que o `cybersecurity` deve olhar no fechamento).
   - Perguntas em aberto para o Yuri.
5. **Apresente** o plano (ExitPlanMode). Resolva as perguntas em aberto antes de executar.
6. **Após aprovação:** grave o plano em `docs/etapas/etapa-NN.md` (NN com dois dígitos), crie `.claude/squad/journal/etapa-NN.md` a partir do `_TEMPLATE.md` registrando a data e o `git rev-parse HEAD` de início, e comece a execução delegando as tarefas.

Durante a execução: não rode a suíte de testes. Agentes validam só com `pnpm check` no que alteraram.
