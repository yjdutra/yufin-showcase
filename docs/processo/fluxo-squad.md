# Fluxo de trabalho da squad

Este documento define **como** o projeto YuFin é construído. Vale para a sessão principal (orquestrador) e para todos os agentes em `.claude/agents/`.

## Papéis

A **sessão principal do Claude Code é o orquestrador (Tech Lead)**. Ela conversa com o Yuri, entra em modo plano, delega trabalho aos agentes e integra os resultados. Os agentes não conversam entre si; toda troca passa pelo orquestrador ou pelo journal da etapa.

| Agente | Arquivo | Quando chamar |
|---|---|---|
| Arquiteto | `arquiteto` | Planejamento de etapa, ADRs, contratos entre pacotes, decisões de stack |
| Especialista Financeiro | `especialista-financeiro` | Regras Nubank, ciclo de fatura, juros, parsers CSV/OFX, algoritmos de saída do crédito |
| Back-end | `backend` | API, banco, migrations, serviços de domínio |
| Front-end | `frontend` | Dashboard web responsivo (desktop + smartphone) |
| MCP | `mcp` | Servidor MCP (tools, resources, prompts) que expõe a aplicação ao Claude |
| UI/UX | `ui-ux` | Fluxos, wireframes, design system, revisão visual/acessibilidade |
| DevOps | `devops` | Railway, Docker, CI, variáveis de ambiente, observabilidade |
| Cybersecurity | `cybersecurity` | Revisão de segurança no **fechamento** de etapa e em decisões de auth |
| QA | `qa` | Gate de testes no **fechamento** de etapa |
| Curador | `curador` | **Último passo** do fechamento: decide o que entra na memória de cada agente |

## Ciclo de uma etapa

```
┌─ 1. PLANEJAR (modo plano) ─────────────────────────────────────┐
│  /planejar-etapa <N>                                           │
│  orquestrador + arquiteto (+ especialista quando há regra)     │
│  saída: docs/etapas/etapa-NN.md aprovado pelo Yuri             │
└────────────────────────────────────────────────────────────────┘
┌─ 2. EXECUTAR ──────────────────────────────────────────────────┐
│  orquestrador delega tarefas a backend / frontend / mcp / ...  │
│  tarefas independentes rodam em paralelo                       │
│  cada agente: lê memória → trabalha → registra no journal      │
│  SEM testes completos aqui: só typecheck/lint do que mexeu     │
└────────────────────────────────────────────────────────────────┘
┌─ 3. FECHAR ────────────────────────────────────────────────────┐
│  /fechar-etapa <N>                                             │
│  a) qa            → roda a suíte de fechamento, corrige/aponta │
│  b) cybersecurity → revisa o diff da etapa                     │
│     ui-ux         → revisão visual (só se houve tela)   (a‖b)  │
│  c) orquestrador  → corrige o que falhou (volta a a/b se mexeu)│
│  d) curador       → atualiza memórias a partir do journal      │
│  e) commit da etapa + atualização de docs/etapas/etapa-NN.md   │
└────────────────────────────────────────────────────────────────┘
```

Antes do commit, conferir servidores órfãos do e2e (`ps -eo pid,args | grep "[m]ain.ts"`) e matar pelo PID.

Regra de ouro: **testes, revisão de segurança e curadoria acontecem uma vez por etapa**, não por tarefa. Durante a execução, cada agente valida só o mínimo barato (typecheck/lint do pacote que alterou).

## Regra "feature completa"

Toda feature de negócio é entregue nas três superfícies **na mesma etapa**: regra em `packages/domain` → endpoint na API → tool no MCP → tela no dashboard (a tela pode vir numa etapa posterior quando o plano disser, o MCP não). O Claude precisa conseguir operar cada feature desde o primeiro dia.

## Journal da etapa

Arquivo: `.claude/squad/journal/etapa-NN.md`. Cada agente, ao terminar uma tarefa, **acrescenta** uma entrada curta (formato em `.claude/squad/journal/_TEMPLATE.md`). É a única forma de um agente "sugerir" algo para a memória: ele registra candidatos, o curador decide.

## Memória dos agentes

- Local: `.claude/agent-memory/<agente>/MEMORY.md` (versionado no git).
- Injetada automaticamente no início de cada subagente pelo hook `SubagentStart`.
- **Somente o curador escreve** nessas pastas. Um hook `PreToolUse` bloqueia escrita de qualquer outro agente.
- Critérios de curadoria: `.claude/agents/curador.md`.

## Onde fica cada coisa

| Caminho | Conteúdo |
|---|---|
| `CLAUDE.md` | Contexto global carregado em toda sessão (curto) |
| `.claude/agents/` | Definição dos agentes |
| `.claude/agent-memory/` | Memória persistente por agente (só curador escreve) |
| `.claude/skills/` | Skills do projeto (fluxo + conhecimento de domínio) |
| `.claude/hooks/` | Scripts de hook |
| `.claude/squad/journal/` | Journal por etapa |
| `docs/plano-de-construcao.md` | Plano macro: decisões, stack, topologia, segurança, roadmap |
| `docs/produto/` | Narrativa, regras de negócio |
| `docs/arquitetura/` | Visão de arquitetura e ADRs |
| `docs/processo/` | Este fluxo, estratégia de testes, convenções |
| `docs/etapas/` | Roadmap e plano de cada etapa |
