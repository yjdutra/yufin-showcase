# Journal — Etapa 00: Squad e plano de construção

Início: 2026-09-30 · Ref git de início: (nenhum commit ainda)

Registrado pelo orquestrador a partir dos relatórios dos agentes (eles foram instruídos a não escrever arquivos nesta rodada).

---

## [orquestrador] Montagem da squad

- **Feito:** 10 agentes em `.claude/agents/`; memória por agente com injeção via hook `SubagentStart`/`SessionStart` e escrita bloqueada (exceto curador) via `PreToolUse`; skills `regras-financeiras`, `importacao-nubank`, `planejar-etapa`, `fechar-etapa`; plugins mcp-server-dev, frontend-design, typescript-lsp, context7, playwright.
- **Decisões:** plugin `security-guidance` não instalado (revisão por LLM a cada turno contraria a meta de economia).
- **Pendências:** Yuri precisa instalar `typescript-language-server` com sudo; context7 exige autenticação via `/mcp`.
- **Candidatos à memória:**
  - (orquestrador) O hook guard-memory bloqueia também comandos Bash que contenham "agent-memory" junto com `>`, `mv`, `cp` etc. Para testar hooks, escrever o script com a ferramenta Write num arquivo e rodar só o caminho dele.
  - (todos) O hook de injeção de memória foi validado nesta etapa: os três agentes consultados confirmaram que receberam memória e protocolo.

## [arquiteto] Stack e roadmap

- **Feito:** stack fechada, topologia, modelo de dados, roadmap 01–12 e lista de ADRs → consolidados em `docs/plano-de-construcao.md`.
- **Decisões:** serviço único; MCP como `packages/mcp`, montado em `/mcp` e chamando a API via `app.inject`; contratos com `defineEndpoint` próprio; Drizzle 0.45 sem RQB; TS 7 + Biome; auditoria por trigger.
- **Candidatos à memória:**
  - Node local é v20.20; Vitest 5 exige Node ≥ 22.12 (precisa subir para 24).
  - Context7 estava sem autenticação; usar `npm view` + doc oficial como alternativa.
  - typescript-eslint 8.71 só aceita TypeScript < 6.1 (motivo para usar Biome com TS 7).
  - O SDK MCP v2 é dividido em pacotes (`@modelcontextprotocol/server`, `@modelcontextprotocol/fastify`), stateless, Zod 4.

## [especialista-financeiro] Domínio e formatos Nubank

- **Feito:** ordem de dependência D0–D11, algoritmos, perguntas e lista de amostras → `docs/produto/regras-de-negocio.md`; correções nas skills.
- **Decisões:** ciclo como estratégia configurável; fatura atribuída pelo arquivo na importação.
- **Candidatos à memória:**
  - CSV da fatura 2026: valor entre aspas com vírgula decimal e `"- 385,58"` nos negativos.
  - Nubank: fechamento = vencimento − 7 dias; a compra no dia do fechamento vai para a fatura seguinte.
  - Na importação, atribuir a fatura pelo arquivo, não pela data.
  - Fontes sobre formatos do Nubank são majoritariamente PRs de terceiros; sempre validar com arquivo real.

## [cybersecurity] Autenticação e exposição

- **Feito:** recomendação de auth, exposição, controles por etapa, prompt injection e reversibilidade → `docs/plano-de-construcao.md` §4.
- **Decisões:** Bearer no MCP (hash no servidor, 2 hashes para rotação); senha + TOTP na web com cookie `__Host-`; sem CORS; `expectedCount` em operações em massa.
- **Candidatos à memória:**
  - Custom connectors do claude.ai só suportam headers em beta limitado; OAuth é o caminho se um dia o Yuri quiser usar o MCP pelo claude.ai.
  - Cloudflare Access na frente do Railway é contornável pelo domínio `*.up.railway.app`, a menos que o app valide o JWT.
  - Apagar o volume do Railway apaga os backups: é preciso backup off-site.

## Decisões do Yuri (2026-09-30)

- 1 serviço Railway + Postgres; MCP só para o Claude Code (Bearer); vencimento/ciclo a confirmar com fatura real; GitHub privado + autodeploy.

---

## [curador] Fechamento

**Entrou**
- orquestrador: armadilha do hook guard-memory (bloqueia Bash com "agent-memory" + `>`/`mv`/`cp`; testar hooks via script gravado com Write).
- cybersecurity: Cloudflare Access é contornável por `*.up.railway.app` sem validação do JWT no app.

**Saiu:** nada (memórias estavam vazias, exceto as preferências iniciais).

**Descartados (já documentados)**
- Node 20 local / Node 24, TS 7 + Biome, SDK MCP v2, OAuth/claude.ai, backup off-site: em `docs/plano-de-construcao.md`.
- Fechamento = vencimento - 7 dias e formato CSV 2026: em `regras-de-negocio.md` e skill `importacao-nubank`.
- Atribuir fatura pelo arquivo: decisão já registrada nos docs/skills.
- Hook de injeção validado: estado da etapa, não reutilizável.
- Context7 sem auth: pendência temporária, já no plano.
- Fontes de terceiros sobre formatos Nubank: já coberto pela skill ("relatado").

**Recomendações de doc:** registrar em `docs/processo/fluxo-squad.md` o comportamento do guard-memory (opcional); Cloudflare/`*.up.railway.app` poderia ir em `plano-de-construcao.md` §4.
