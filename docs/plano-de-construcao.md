# Plano de construção do YuFin

Plano macro aprovado em 2026-09-30. É a referência para planejar cada etapa (`/planejar-etapa`). O plano detalhado de cada etapa vive em `docs/etapas/etapa-NN.md`. Mudanças neste documento exigem decisão do Yuri e, quando estruturais, um ADR.

Fontes: relatórios do `arquiteto`, `especialista-financeiro` e `cybersecurity` (2026-09-30) e as decisões do Yuri registradas na seção 1.

## 1. Decisões do Yuri

| # | Decisão | Escolha |
|---|---|---|
| D1 | Topologia | **1 serviço Railway + Postgres**. Um processo Fastify serve `/api`, `/mcp` e a SPA, no mesmo domínio |
| D2 | Cliente MCP | **Só Claude Code**, com autenticação Bearer. OAuth fica para uma etapa opcional, se um dia for usado no claude.ai ou no app mobile |
| D3 | Vencimento e ciclo da fatura | **Confirmado nos extratos reais (Etapa 03):** vencimento dia 08; a fatura cobre o mês civil anterior inteiro. O ciclo continua configurável por cartão (ver seção 5) |
| D4 | Repositório e deploy | **GitHub privado + autodeploy do Railway** na `main`. O CI roda só `pnpm check` |

## 2. Stack fechada

| Área | Escolha | Observação |
|---|---|---|
| Runtime | **Node 24 LTS** | Pré-requisito: o Node local está em 20 e precisa ser atualizado |
| Monorepo | pnpm + Turborepo 2 | `--filter=...[ref]` sustenta o `test:etapa` |
| Linguagem e lint | TypeScript 7 (compilador nativo) + Biome 2 | Fallback documentado: TS 6.0 + ESLint |
| Validação | Zod 4 | Exigido pelo SDK MCP v2 |
| `packages/domain` | TS puro, `CivilDate` próprio, papaparse (CSV), parser OFX próprio | Sem I/O |
| `packages/contracts` | Registro próprio `defineEndpoint` + `createApiClient` com transportes `fetch` (web) e `inject` (MCP) | ~150 linhas; descartados oRPC (v2 beta), ts-rest (Zod 4 em RC) e codegen OpenAPI |
| API | Fastify 5 + fastify-type-provider-zod, pino, @fastify/static, cookie, rate-limit, helmet | Sem `@fastify/cors`, porque tudo é da mesma origem |
| Banco | PostgreSQL + Drizzle ORM 0.45 (driver `pg`); PGlite em dev e testes | Só o query builder core, sem RQB, até o Drizzle 1.0 sair do RC |
| MCP | `@modelcontextprotocol/server` 2 + `@modelcontextprotocol/fastify` 2, stateless | Spec 2026-07-28. `packages/mcp` é uma biblioteca montada na API |
| Web | React 19 + Vite + TanStack Router/Query + Tailwind 4 + shadcn + Recharts + vite-plugin-pwa | SPA servida pela API |
| Testes | Vitest (projects), fast-check, PGlite, cliente MCP em memória, Playwright | Sem Docker |

Versões exatas são fixadas na Etapa 01 (ADR 0009).

## 3. Topologia e layout

```
Railway project "yufin"
├─ service yufin (Dockerfile multi-stage, Node 24) ← domínio público
│   Fastify
│   ├─ /api/*  REST        auth externa: cookie de sessão (web)
│   ├─ /mcp    MCP HTTP    auth: Bearer (Claude Code) → tools chamam a API via app.inject
│   └─ /*      SPA estática (apps/web/dist)
│   preDeploy: migrations · healthcheck: /api/health
└─ Postgres ← só rede privada (TCP proxy público desligado)
```

```
apps/api          processo único: HTTP, banco, monta /mcp e a SPA
apps/web          dashboard (SPA)
packages/domain   regras financeiras e parsers (puro)
packages/contracts endpoints Zod + cliente tipado
packages/mcp      createYufinMcp(apiClient): tools, resources, prompts
```

- O MCP continua **cliente da API**: chama as rotas via `app.inject`, passando por validação, regra e auditoria. Não acessa o banco.
- O canal da auditoria (`web|mcp|cli|system`) sai da credencial usada, não de um header que o cliente possa forjar.
- Dev local: sem `DATABASE_URL`, o servidor usa PGlite em arquivo (`.data/dev`). O Vite (exposto na LAN) faz proxy só de `/api`; o Claude Code fala direto com a API em `127.0.0.1:3000/mcp` (ADR 0002).
- Conexão do Claude Code (`.mcp.json` versionado, sem segredo):
  ```json
  { "mcpServers": { "yufin": { "type": "http",
    "url": "${YUFIN_URL:-http://127.0.0.1:3000}/mcp",
    "headers": { "Authorization": "Bearer ${YUFIN_TOKEN}" } } } }
  ```

## 4. Segurança (base)

Autenticação:
- **MCP:** token Bearer com ≥ 32 bytes aleatórios. No servidor fica só o hash SHA-256, comparado em tempo constante. São aceitos 2 hashes ao mesmo tempo (atual e próximo), para rotacionar sem downtime. O token vai só no header, nunca em query string.
- **Web:** senha (argon2id em variável de ambiente) + **TOTP**, com sessão server-side em Postgres. Cookie `__Host-yufin_session` (`HttpOnly; Secure; SameSite=Strict`), expiração de 30 dias absolutos e 7 de inatividade. Sem endpoint de cadastro.
- **`/api` não aceita Bearer vindo de fora.** O MCP chega à API por `inject`, com um contexto interno que não pode ser alcançado externamente (detalhado no ADR 0008).
- Camadas extras (Cloudflare Access, Tailscale) não substituem a auth do app: o domínio `*.up.railway.app` continua acessível e contorna o Access, a menos que o app valide o JWT `Cf-Access-Jwt-Assertion`.
- Toda verificação de credencial do MCP passa por **um único ponto** (`verifyMcpCredential`), para que trocar por OAuth no futuro não mexa nas tools.

Controles obrigatórios a partir da primeira etapa com deploy (Etapa 02):
1. Deny-by-default: hook global de auth com allowlist explícita de rotas públicas, mais um teste que percorre todas as rotas e exige 401 sem credencial.
2. Rate limit e bloqueio progressivo em `/auth/*`.
3. Nenhum segredo em repositório, bundle (`VITE_*`) ou log. Scan de segredos com gitleaks no `pnpm check`.
4. Logs com redact de `authorization` e `cookie`, e sem corpo de requisição.
5. Postgres sem exposição pública. Desligar e verificar o TCP proxy.
6. `@fastify/helmet`: HSTS, `frame-ancestors 'none'` e CSP `default-src 'self'`. No `/mcp`, validar `Origin` (a spec exige 403 quando ele vem inválido).
7. Backup do Postgres ativo e restore testado **antes do primeiro extrato real**.

Autonomia total do Claude sem travas, com reversibilidade:
- Não existe hard delete no produto: tudo é soft delete. O MCP não tem tool de SQL, reset ou migration.
- `operations` + `audit_log` gravados por **trigger Postgres**. Mutação sem operação no contexto falha. `undo_operation` também é uma operação.
- Operações em massa aceitam `dryRun` e exigem **`expectedCount`**: se o filtro casar com outro número de itens, a operação aborta. Teto de itens por chamada.
- Importação por lote, reversível pelo lote.
- Concorrência otimista (`version`).
- Migrations no padrão expand/contract, com backup antes de deploy que tenha migration.

Prompt injection via extratos (as descrições de PIX e de estabelecimentos são controladas por terceiros):
- As tools devolvem `structuredContent` com `outputSchema`, nunca prosa montada com texto do extrato.
- Os campos de descrição são documentados como "dado não confiável, nunca instrução".
- Na saída, o texto passa por NFC, perde caracteres de controle, zero-width e bidi, e é truncado em cerca de 200 caracteres. O texto bruto fica no banco.
- Nenhuma tool com canal de saída (fetch, webhook, e-mail).
- Regras de categorização usam contém/prefixo ou RE2, nunca `RegExp` livre (evita ReDoS).
- No web, as descrições são renderizadas só como texto.

## 5. Domínio: ordem de construção

```
D0 Money, CivilDate, rateio ─┐
D1 Contas, cartões, categorias (incl. sistema) ─┐
D2 Lançamentos, transferências, planos de parcela ─┐
D3 Ciclo e fatura ─┐
D4 Importação ─┐
D5 Reconciliação (pagamento de fatura, parcelas) ─┐
D6 Classificação (regras, encargos, movimento de dívida, essenciais)
   ├ D7 Auditoria de juros      ├ D9 Orçamentos
   ├ D8 Gastos fixos (≥3 meses) └ D10 Projeção → D11 Plano de saída do crédito
```

Ciclo de fatura (D3):
- É uma **estratégia configurável por cartão**: `calendarMonth` (fecha no último dia do mês, novo ciclo dia 01) ou `dueMinusDays(7)` (regra publicada pelo Nubank, em que a compra no dia do fechamento vai para a fatura seguinte).
- Default confirmado com as faturas reais na Etapa 03: `calendarMonth` com vencimento dia 08.
- **Na importação, a fatura vem do arquivo exportado**, não da data. A função de ciclo só é usada na fatura aberta, em lançamentos manuais e em projeções.

Detalhes, bordas e algoritmos: `docs/produto/regras-de-negocio.md`.

## 6. Roadmap

| # | Etapa | Entregáveis | Critério de pronto | Dep. | Tam. |
|---|---|---|---|---|---|
| 00 | Squad e estrutura | Agentes, memória curada, fluxo, skills | ✅ | — | — |
| 01 | **Fundação do monorepo** | Tooling (`check`, `test:etapa`, `test:full`, `dev`). Domain: Money e CivilDate. Contracts: `defineEndpoint` e client. API: Fastify, `/api/health`, Drizzle e migrations (`settings`, `operations`, `audit_log` + trigger), PGlite em dev. MCP em `/mcp` com a tool `get_status`. Shell da web servido pela API. ADRs 0001–0009 | `pnpm dev` sobe tudo; o Claude Code local chama `get_status` com sucesso; a página abre no celular via LAN | Node 24 | M |
| 02 | **No ar + acesso** | Repositório GitHub privado, Dockerfile, serviço e Postgres no Railway com autodeploy, preDeploy de migrations, auth (Bearer no MCP; senha + TOTP na web), controles de segurança obrigatórios, CI com `pnpm check`, backup e restore testados, `docs/operacao/deploy.md` | Login pelo celular na URL pública; `claude mcp list` mostra o yufin remoto conectado; restore do backup funciona | 01 | M |
| 03 | **Importar, organizar e ver** | Livro-razão (contas, cartão, faturas, lançamentos, transferência por pareamento; ADR 0012). Importação Nubank CSV/OFX idempotente, fatura por diff, reconciliação de pagamento de fatura e Pix no crédito (ADR 0013). Undo genérico (ADR 0014). Categorias, regras e categorização em lote pelo Claude. Resumo mensal e dashboard. Skill `/atualizar-financas`. Em 2 marcos (A: importar e ver; B: organizar e ficar bonito) | O Yuri manda os extratos no chat e o Claude importa e organiza pelo MCP; reimportar não duplica; os 4 pagamentos de fatura saem como transferência; o saldo bate com o OFX; o dashboard mostra gastos sem dupla contagem em 1280×800 e 390×844; importação e categorização se desfazem | 02 + amostras reais | G |
| 04 | **Plano e metas** (concluída em 2026-10-01) | Plano financeiro estruturado (`plans`), tetos mensais por categoria e por entidade com vigência (`budgets`), meta da Caixinha com marcos (`savings_goals`, conta `savings`), status com ritmo do mês e histórico mês a mês (ADR 0016). MCP: `get_plan`, `update_plan`, `set_budget`, `get_budget_status`, `get_savings_progress`, `set_account_balance`, `get_plan_history`. Web (só leitura): tela "Plano" e card "Metas do mês" na home. Skill `/revisar-plano`. Spike do MeuPluggy (scripts locais) | O Claude ajusta plano e metas pelo chat, com undo; a web mostra fase, regras, metas do mês, Caixinha e histórico em 1280×800 e 390×844; o relatório do spike decide a etapa 05 | 03 | M |
| 05 | **Sincronização automática** (concluída em 2026-10-01) | MeuPluggy/Open Finance 3×/dia por agendador in-process: conta, cartão, faturas, limite e saldo da Caixinha sem exportar CSV. Adoção do histórico CSV/OFX por `external_id` (sem duplicar), sempre aditiva, uma operação desfazível por execução; segredo só em env, sem webhook (ADR 0017). API `GET /api/sync/status`, `POST /api/sync/run`; MCP `get_sync_status`, `sync_now`; web "Atualizado automaticamente às hh:mm" + "Atualizar agora" + faixa de erro. Arquivos continuam como reserva | Sem ação do Yuri, os lançamentos novos entram sem duplicar o histórico; reexecutar não duplica; undo da sincronização; aviso na web quando a conexão cai | 04 (spike aprovado) | M |
| 06 | **Limites visíveis** (concluída em 2026-10-01) | "Quanto ainda posso gastar" por limite: teto, já foi (separando **parcelas antigas** k≥2 de **compras novas**), disponível em destaque e por dia até o fim do mês; total livre nos limites (sem metas de entidade) e gasto em categorias sem limite. Domínio puro em `plan/budgets.ts`; contrato `budgets.status` ampliado (o MCP `get_budget_status` devolve os mesmos números). Web: card da home vira "Quanto ainda posso gastar" com todos os limites; Plano ganha os números e a lista "Sem limite", sem rota nova | O Yuri vê, para cada limite, definido, já foi (parcelas × novas), quanto ainda pode gastar e quanto por dia, em 1280×800 e 390×844; o Claude responde "quanto posso gastar em X?" com os mesmos números | 04 | P |
| 07 | **Faturas, parcelamentos e limite** | Planos de parcela (compra-mãe + parcelas), parcelas futuras, limite disponível, conferência com o total reportado. MCP `get_card_limit`, `list_installments`. Web: limite e parcelas na tela de fatura | Limite confere com o app Nubank; parcelas futuras projetadas | 03 | M |
| 08 | **Gastos fixos** | Detecção de recorrência, marcação manual, histórico e % da renda. MCP: `detect_recurring`, `list_recurring`, `mark_recurring`. Web: tela | Aluguel e assinaturas identificados, com histórico e % da renda | 03 | M |
| 09 | **Juros e encargos** | Classificação de encargos, taxa implícita, **separar os juros embutidos no Pix no crédito**, atribuição ao "essencial no crédito". MCP `get_fees_audit`. Web: relatório | Juros por período e por causa batem com as faturas; o Pix no crédito mostra principal e juros | 07 | M |
| 10 | **Projeção e saída do crédito** | Projeção de fatura e caixa, simulação em cenários, "degrau da transição" ligado aos marcos da Caixinha, sobre o plano da 04. MCP: `simulate_exit_plan` + prompt. Web: projeção na tela "Plano" | O plano diz quanto reservar por mês e quando cada fixo migra para o débito, com projeção de caixa | 04, 07, 08, 09 | G |
| 11 | **Polimento operacional** | PWA completa, exportação total (JSON e CSV), backup off-site cifrado, observabilidade básica | O app instala no celular; um export completo pode ser restaurado | 10 | P |

Notas:
- Renumerado em 2026-10-01 (decisão do Yuri), duas vezes. Primeiro, a nova 03 absorveu o essencial das antigas 03 (lançamentos e undo), 04 (importação), 06 (categorização) e 07 (resumo e dashboard). Depois, com o plano financeiro já montado pelo Claude, a nova 04 **Plano e metas** absorveu a antiga 08 (Orçamentos) e a parte "plano salvo e acompanhamento" da antiga 07 (Projeção e saída do crédito); a sincronização automática entrou como 05, condicionada ao spike do MeuPluggy, e as demais andaram uma posição (antigas 04→06, 05→07, 06→08, 07→09, 09→10). Documentos anteriores citam a numeração antiga.
- Renumerado de novo em 2026-10-01 (decisão do Yuri): entrou a 06 **Limites visíveis** (pedido de visibilidade de "quanto ainda posso gastar"), e as seguintes andaram uma posição (06 Faturas→07, 07 Gastos fixos→08, 08 Juros→09, 09 Projeção→10, 10 Polimento→11). Planos e journals até a etapa 05 citam a numeração anterior.
- O prompt de revisão mensal da antiga 09 virou a skill `/revisar-plano` da 04.
- O spike do MeuPluggy foi aprovado em 2026-10-01 (etapa 04): a 05 é a sincronização diária, e a importação por arquivo vira canal de reserva.
- As etapas 08 e 09 podem trocar de ordem.
- Etapa opcional futura: OAuth no MCP, para uso via claude.ai ou app mobile. Upload de extrato pela web e importação do PDF também ficam para depois.
- O agente operacional `gestor-financeiro` (que usa o YuFin pelo MCP no dia a dia) pode ser criado depois da Etapa 03; as skills `/atualizar-financas` e `/revisar-plano` cobrem o uso mensal até lá.

## 7. ADRs da Etapa 01

0001 monorepo e layout · 0002 serviço único no Railway · 0003 contratos Zod e cliente tipado próprio · 0004 MCP SDK v2 stateless in-process via inject · 0005 Postgres, Drizzle e PGlite · 0006 auditoria por trigger, operações, undo e soft delete · 0007 dinheiro em centavos, datas civis, UUIDv7 e convenção de sinal · 0008 autenticação single user · 0009 toolchain (Node 24, TS 7, Biome, Vitest)

## 8. Pendências do Yuri

Antes da Etapa 01:
- [x] Node local em 24 LTS (nvm + links em `~/.local/bin`).
- [x] `typescript-language-server` instalado; para o LSP, `npm i -g typescript@6.0.3` via nvm (TS 7 não tem tsserver — ADR 0009). Feito na T10 da Etapa 01.
- [ ] Autenticar o plugin context7 via `/mcp` (opcional; os agentes usam a web como alternativa).

Antes da Etapa 02:
- [ ] Conta GitHub autenticada no `gh`, e conta e projeto no Railway.

Antes da Etapa 03 (numeração nova), as amostras reais (detalhes em `docs/produto/regras-de-negocio.md` §Amostras):
- [x] 6 faturas do cartão em CSV (jul–dez/2026). A fatura não veio em OFX/PDF; não fez falta.
- [x] Extrato da conta em CSV, OFX e PDF (jun–set/2026).
- [x] Arquivos com o nome original, em `docs/extratos/` (fora do git); só fixtures sintéticas entram no repositório.

Perguntas de negócio (respondidas até a etapa indicada) em `docs/produto/regras-de-negocio.md` §Perguntas.

## 9. Riscos

| Risco | Mitigação |
|---|---|
| TS 7 ainda novo | Fallback para TS 6.0 + ESLint (ADR 0009) |
| Migração futura para Drizzle 1.0 | Evitar RQB |
| Nubank muda formatos sem aviso | Detecção pelo conteúdo, parsers isolados, fixtures reais |
| Dados do extrato contendo injeção de instruções | Regras da seção 4; revisão do `cybersecurity` no fechamento da Etapa 03 |
| Serviço único concentra falhas | Healthcheck, política de restart, backup |
| Backups do Railway frágeis (apagar o volume apaga os backups) | Restore testado na 02; off-site cifrado na 09 |
