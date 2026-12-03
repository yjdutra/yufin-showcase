# Etapa 03 — Importar, organizar e ver

Status: **concluída** (2026-10-01) · Início: 2026-10-01 · Ref git de início: 28fe8e2 · Plano aprovado pelo Yuri em 2026-10-01


## Contexto

O objetivo foi definido pelo Yuri: **"quero mandar minhas faturas e que o agente organize; tem que ficar bonito para mim"**.

A Etapa 02 deixou o YuFin no ar (Railway, login, MCP de produção), mas o app ainda não tem nenhum dado financeiro. Esta etapa junta o essencial das antigas etapas 03, 04, 06 e 07 numa entrega vertical. Ela parte dos extratos reais que o Yuri colocou em `docs/extratos/`, que fica fora do git:
- 6 faturas CSV do cartão, de julho a dezembro de 2026;
- 4 meses de conta (junho a setembro), em CSV, OFX e PDF.

**Prioridades do Yuri (2026-10-01)**
- **Canal principal de entrada:** o Yuri manda os extratos **no chat do Claude Code local** ("atualiza com estes arquivos"), e o Claude importa e organiza tudo pelo MCP de produção. **Não** há envio pelo celular nem upload pela web nesta etapa.
- **A visualização prioriza a web no desktop.** O celular continua responsivo, como alvo secundário.

A etapa sai em **2 marcos**, cada um com deploy, para o Yuri ver progresso:
- **Marco A:** importar e ver os lançamentos e as faturas.
- **Marco B:** o Claude organiza em categorias, e o dashboard fica bonito.

**Critério de pronto**
1. **Claude Code (canal principal):** o Yuri cola ou aponta os arquivos no chat ("atualiza o YuFin com estes extratos"). A skill `/atualizar-financas` faz tudo pelo MCP de produção:
   1. lê os arquivos locais;
   2. chama `import_statements`;
   3. confere os totais;
   4. categoriza o que estiver sem categoria, criando regras;
   5. pergunta ao Yuri só o que for ambíguo;
   6. responde com um resumo e o link do dashboard.

   Reimportar não duplica nada.
2. **Web (visualização):** o Yuri abre o YuFin no desktop e vê lançamentos, faturas e o dashboard. Pode trocar a categoria de um lançamento e desfazer.
3. **Visão geral:** mês a mês, mostra gastos sem dupla contagem, receitas, saldo do mês, saldo da conta, gasto por categoria, evolução de 6 meses e próximas faturas. Fica bonita em 1280×800 e em 390×844.
4. **Undo:** toda importação e toda categorização pode ser desfeita, pela web e pelo MCP.
5. **Dados reais conferidos:** os 4 pagamentos de fatura saem pareados como transferência e o saldo da conta bate com o OFX.

## Regras confirmadas nos extratos reais (especialista financeiro)

**Fatura do cartão**
- **Ciclo.** O vencimento é o dia 08, e a fatura cobre o **mês civil anterior inteiro**, do dia 1 ao último dia. O "[a confirmar]" sai do CLAUDE.md e das regras.
- **Correção de regra.** A estratégia "mês civil" fecha no **último dia do mês**, não no dia 30. A skill `regras-financeiras` e o `regras-de-negocio.md` serão corrigidos.
- **Qual fatura.** Na importação, a fatura vem do nome do arquivo (`Nubank_AAAA-MM-DD.csv` = vencimento; tolera " (1)"). Os dados reais têm um lançamento tardio, o que prova que não dá para usar a data da linha.
- **Faturas futuras** (11-08 e 12-08) são provisórias. Reimportar a mesma fatura **compara e substitui**:
  - linhas que casam mantêm a categoria;
  - linhas novas entram;
  - linhas que sumiram vão para soft delete.

**Pagamento de fatura e transferências**
- "Pagamento de fatura" (conta) ↔ "Pagamento recebido" (cartão) é **transferência**. Nos dados reais casam 4 de 4 com valor e data exatos. A janela é ±3 dias, e o pagamento quita a fatura anterior.
- Entre o pagamento e o total da fatura há uma diferença de 5 a 7 centavos, provável arredondamento. A tolerância é de 10 centavos.

**Pix no Crédito**
- O "Pix no Crédito" e o "Limite convertido em saldo" do cartão são **transferência cartão → conta, não gasto**.
- Na conta, "Valor adicionado na conta por cartão de crédito" é a outra perna dessa transferência. O gasto real é o "Transferência enviada pelo Pix", também na conta.
- O lado do cartão vem de 4% a 14% maior (juros embutidos). A separação desses juros fica para a etapa de juros. Até lá, a fatura mostra o bloco "Pix no crédito" separado, para o total bater.

**Outras linhas**
- "Parcelamento de Fatura" vai para `movimento_divida` (não é gasto).
- `IOF de "X"` vai para `encargos.iof_internacional`, ligado à compra X.
- "Estorno de "X"" abate a categoria da compra original.
- "Crédito em conta" **não** é receita por padrão: fica "a classificar", e o Claude pergunta ao Yuri.

**Idempotência**
- **Conta (CSV e OFX):** a chave é `uuid + sinal + ordinal`. No OFX, tira o sufixo `:reversal` do FITID antes. Assim, importar o CSV e o OFX do mesmo mês não duplica.
- **Fatura, linha comum:** `vencimento + data + valor + título + ordinal`. O ordinal cobre 4 compras idênticas no mesmo dia, que existem nos dados reais.
- **Fatura, parcela:** `vencimento + título sem sufixo + k/N + valor + ordinal`, **sem a data**, porque o Nubank redata as parcelas futuras.

**Outros pontos**
- **Saldo da conta:** âncora no `LEDGERBAL` do OFX. A cadeia confere exata de junho a setembro.
- **Competência no dashboard:** a data do lançamento. Parcelas usam a data que vem no arquivo.

## Desenho técnico (arquiteto)

**ADRs novos**
- **0012 Livro-razão.** O lançamento tem `kind` (`regular | transfer | debt_movement`); só `regular` entra em gasto e receita. `transfer_id` só marca o pareamento.
- **0013 Importação idempotente.** Chaves com versão (`v1:`); fatura é substituída pela comparação com o arquivo.
- **0014 Undo genérico.** Lê o `audit_log` em ordem reversa e restaura com `jsonb_populate_record`. Insert vira soft delete; update restaura o `before`. Se uma operação posterior tocou as mesmas linhas, devolve 409.

**Tabelas** (todas auditadas com `yufin_attach_audit`, com UUIDv7, centavos em `bigint` e `deleted_at`)
- **Migration `0005_ledger` (Marco A):**
  - `accounts`: conta corrente e cartão, criados automaticamente na 1ª importação; ciclo e `due_day` ficam no cartão.
  - `invoices`: UNIQUE `(account_id, due_date)`; o status é derivado, não fica em coluna.
  - `import_batches`.
  - `transactions`: UNIQUE `(account_id, idempotency_key)` sem filtro de `deleted_at`, para que a linha que reaparece seja restaurada e não duplicada.
  - `balance_snapshots`.
- **Migration `0006_categories` (Marco B):**
  - `categories`: 2 níveis, `system_key`, `kind`, `color` como chave de token (`cat-1…6`), `icon` de uma lista fechada do lucide.
  - `category_rules`: `equals | prefix | contains` sobre a descrição normalizada.
  - Seed da taxonomia na própria migration.
  - Em `transactions`: `category_id`, `category_source` (`rule | manual`). Uma categoria escolhida à mão nunca é sobrescrita por regra.

**Arquivo:** a API recebe JSON `{fileName, content ≤ 512 KiB, dryRun?}`, um arquivo por chamada, e cada arquivo tem o seu undo. O Claude Code lê o arquivo local e manda o conteúdo pelo MCP. Sem multipart e sem upload pela web nesta etapa: o endpoint já serve para um upload web no futuro, se o Yuri quiser.

**Endpoints e tools MCP**

| Marco | API | Tool MCP |
|---|---|---|
| A | `GET/PATCH /api/accounts` | `list_accounts`, `update_account` |
| A | `POST /api/imports` (dryRun), `GET /api/imports` | `import_statements` (até 12 arquivos), `list_imports` |
| A | `GET /api/invoices`, `/:id` | `list_invoices`, `get_invoice` |
| A | `GET /api/transactions` (filtros, cursor), `PATCH`, `DELETE` | `list_transactions`, `update_transaction`, `delete_transaction` |
| A | `POST/DELETE /api/transfers` | `link_transfer`, `unlink_transfer` |
| A | `GET /api/operations`, `POST /api/operations/:id/undo` (dryRun) | `list_operations`, `undo_operation` |
| B | CRUD `/api/categories`, `/api/category-rules`, `POST …/apply` (dryRun) | `list_categories`, `create_category`…, `upsert_category_rule`, `apply_category_rules` |
| B | `GET /api/transactions/groups`, `POST /api/transactions/categorize` (dryRun, `createRules`) | `list_transaction_groups`, `categorize_transactions` |
| B | `GET /api/reports/monthly?month=`, `/overview?months=6` | `get_monthly_summary`, `get_overview` |
| B | — | prompt MCP `organizar_financas` |

Texto vindo de extrato sempre passa por `sanitizeUntrustedText` (`packages/mcp/src/untrusted-text.ts`).

**O que já existe e será reaproveitado**
- `withOperation`: `apps/api/src/db/with-operation.ts`.
- `newId`: `apps/api/src/db/ids.ts`.
- `defineEndpoint` e `registerEndpoint`: `packages/contracts/src/endpoint.ts` e `apps/api/src/http/register-endpoint.ts`.
- `defineTool`: `packages/mcp/src/define-tool.ts`.
- `money.ts`, `civil-date.ts` e `allocate.ts`: `packages/domain/src`.

## Telas (UI/UX)

**O desenho parte do desktop (1280×800).** O celular recebe a versão responsiva.

- **Shell:** **sidebar** de 232 px a partir de 1024 px; abaixo disso, **barra inferior** com 3 abas: Visão geral · Lançamentos · Faturas. O mês fica na URL (`?mes=2026-09`).
- **Visão geral:**
  - KPIs: "Gastos do mês" em destaque, Receitas, Saldo do mês e Conta "em dd/mm".
  - **Gasto por categoria** em barras horizontais ordenadas: 6 maiores + Outros, e o clique filtra Lançamentos.
  - **Últimos 6 meses** em colunas Gastos × Receitas; juros numa linha em magenta.
  - Próximas faturas.
  - Aviso "N sem categoria · [Copiar pedido para o Claude]".
- **Lançamentos:** tabela no desktop e cards no celular; busca e filtros (conta ou cartão, categoria, "sem categoria"). O chip da categoria troca a categoria e oferece "Desfazer". Parcela aparece como `3/10`; transferência sem sinal e com ⇄.
- **Faturas:** lista à esquerda e detalhe à direita no desktop; no celular, navega com ‹ ›. Status Futura, Aberta, Fechada ou Paga, sempre com palavra e ícone. A composição separa compras, Pix no crédito e encargos.
- **Sem tela de Importar.** A web mostra a última importação ("Atualizado em dd/mm · N lançamentos") e, no estado vazio, a instrução "Mande seus extratos para o Claude Code: *atualiza o YuFin com estes arquivos*".
- **Tokens novos:** paleta categórica `cat-1…6` + `cat-neutral`, já validada para daltonismo e contraste nos dois temas; `chart-expense` e `chart-income`.
- **Restrição de CSP:** Radix Dialog/Select e sonner injetam `<style>`, o que a CSP bloqueia. Por isso:
  - usar `<dialog>`/`popover` nativos e um toast próprio;
  - não usar o `ChartContainer` do shadcn; usar Recharts direto, com `fill="var(--token)"`.
- **Estado vazio:** o card "Nada importado ainda" com a instrução para o Claude Code; os KPIs ficam ocultos, nunca zerados.

## Tarefas

### Marco A: importar e ver

| # | Onda | Agente | Entrega | Dep. |
|---|---|---|---|---|
| A1 | 0 | arquiteto | ADRs 0012–0014; `visao-geral.md`; roadmap renumerado em `plano-de-construcao.md` e `etapas/README.md` | — |
| A2 | 0 | backend | **Contratos do Marco A primeiro** (`packages/contracts/src/endpoints/{accounts,imports,invoices,transactions,transfers,operations}.ts`), para destravar mcp e frontend | — |
| A3 | 1 | especialista-financeiro | Domínio puro em `packages/domain/src/import/` e `invoice-cycle.ts`: parsers BRL, CSV RFC 4180, CSV da conta, OFX SGML seguro, `normalizeDescription`, `classifyNubankLine`, `idempotencyKey`, `planInvoiceImport`, `reconcileTransfers`; fixtures **sintéticas**; correção da skill e das regras | — |
| A4 | 1 | backend | Schema `ledger.ts` + migration 0005; serviços `import.ts` e `undo.ts`; rotas | A2 |
| A5 | 1 | ui-ux | `docs/ux/telas/{shell,visao-geral,lancamentos,faturas}.md` (desktop primeiro) + tokens no `design-system.md` | — |
| A6 | 2 | mcp | Tools do Marco A em `packages/mcp/src/tools/` + `docs/arquitetura/mcp-tools.md`. Skill de projeto `.claude/skills/atualizar-financas/SKILL.md` (Marco A: importar e conferir; o Marco B acrescenta a categorização) | A2 |
| A7 | 2 | frontend | Shell novo (sidebar + barra inferior), `/lancamentos`, `/faturas`, estado vazio e "última atualização" na home | A2, A5 |
| A8 | 2 | backend | Integra o domínio (A3) nos serviços; testa `jsonb_populate_record` e `FOR UPDATE` no PGlite | A3, A4 |
| GA | 3 | qa + cybersecurity (rápido) + ui-ux | Gate do marco, deploy e importação real em produção (abaixo) | A1–A8 |

### Marco B: organizar e ficar bonito

| # | Onda | Agente | Entrega | Dep. |
|---|---|---|---|---|
| B1 | 1 | especialista-financeiro | Taxonomia do seed, `matchRule`, `monthlySummary` (agregação pura) | GA |
| B2 | 1 | backend | Contratos B primeiro → migration 0006 com seed, rotas de categorias, regras, grupos, categorize e reports; regras aplicadas na importação | GA |
| B3 | 2 | mcp | Tools do Marco B + prompt `organizar_financas`; a skill `atualizar-financas` ganha o passo de categorizar | B2 (contratos) |
| B4 | 2 | frontend | Dashboard (Recharts), chip e popover de categoria, troca com "Desfazer", "sem categoria" | B2 (contratos), A5 |
| GB | 3 | qa + cybersecurity + ui-ux → curador | Fechamento da etapa, deploy, e o Claude organiza os dados reais | B1–B4 |

Durante a execução, cada agente roda só o `pnpm check`. Os testes completos rodam nos gates.

## O que o Yuri faz

- **No Marco A:**
  1. Clicar em **Sync Changes** quando eu avisar.
  2. No chat: "atualiza o YuFin com os extratos de docs/extratos". O Claude importa e confere.
  3. Abrir o YuFin no desktop e olhar Lançamentos e Faturas.
- **No Marco B:**
  1. No chat: "organiza meus gastos". Isso também acontece sozinho a cada atualização.
  2. Responder às poucas perguntas do Claude: o que são a entrada mensal fixa, os "Crédito em conta" pequenos e os Pix para pessoas.
  3. Ver o dashboard no desktop.
- **Daqui em diante, todo mês:** arrastar os arquivos novos do Nubank para o chat do Claude Code e dizer "atualiza".

## Testes de fechamento

- **Domínio** (it.each + fast-check):
  - `parse(format(c)) = c` nos dois formatos BRL; `"- 0,00"` vira 0.
  - CSV com aspas dobradas, BOM e CRLF.
  - Sufixos de parcela; `0/3` e `4/3` não são parcela.
  - Ciclo dia 08 ≡ mês civil de 2026 a 2030.
  - OFX com e sem tags de fechamento; DOCTYPE/ENTITY rejeitado.
  - `n(n(x)) = n(x)` na normalização.
  - Resumo: Σ categorias = despesas, e transferência não altera gastos.
- **Idempotência:** importar duas vezes = importar uma; CSV + OFX do mesmo mês dão 0 novas; 4 linhas idênticas dão 4 lançamentos; fatura futura reexportada com parcela redatada mantém a categoria e manda para soft delete o que sumiu.
- **Reconciliação:** pagamento exato e com ±3 dias; dois candidatos não pareiam e geram aviso; Pix no crédito conta uma vez só.
- **API (PGlite):**
  - importar → lançamentos → undo da importação volta ao estado anterior;
  - undo com operação posterior dá 409;
  - categorizar por grupo com `createRules`, e a importação seguinte já chega categorizada;
  - categoria manual não é sobrescrita por regra.
- **MCP:** a sequência `import_statements` → `list_transaction_groups` → `categorize_transactions` → `get_monthly_summary` pelo cliente em memória.
- **e2e** (Playwright, 1280 primeiro e 390, CSP real): carregar fixture pela API → lançamentos → trocar categoria → desfazer → dashboard sem erro de console ou de CSP.

## Pontos de atenção (revisão rápida de segurança)

- Limite de tamanho e de linhas na importação.
- OFX sem DOCTYPE/ENTITY.
- SQL do undo restrito à lista de tabelas permitidas.
- Texto de extrato nunca vira instrução no MCP (`sanitizeUntrustedText`).
- Nenhum extrato real em fixture ou no git.

## Verificação ponta a ponta

1. `pnpm test:full` verde.
2. Em produção, depois do deploy, rodar `/atualizar-financas` com os arquivos de `docs/extratos` pelo MCP `yufin` e conferir:
   - a importação não dá erro;
   - reimportar dá "0 novas";
   - os 4 pagamentos de fatura saem pareados;
   - o saldo da conta no fim do mês bate com o LEDGERBAL do OFX;
   - o total de cada fatura bate com a soma do CSV.
3. `get_status` no `yufin` de produção.
4. Marco B: o Claude categoriza; o dashboard de set/2026 mostra gastos sem os pagamentos de fatura e sem o Pix no crédito duplicado.
5. Screenshots em 1280×800 e 390×844, claro e escuro.

## Decisões tomadas por mim (sem bloquear)

- Linha apagada pelo Yuri não volta numa reimportação.
- `import_statements` não roda em dryRun por padrão, porque o undo existe.
- Pagamento de fatura pareia com ±3 dias.

**Fica para depois:**
- separar os juros do Pix no crédito (etapa de juros);
- importar o PDF;
- upload pela web e compartilhamento pelo celular (fora de prioridade, por decisão do Yuri);
- alternar o tema manualmente.

## Ao aprovar

1. Gravar este plano em `docs/etapas/etapa-03.md`.
2. Criar o journal `etapa-03.md` com a ref `28fe8e2`.
3. Renumerar o roadmap:
   - 04 Faturas, parcelamentos e limite;
   - 05 Gastos fixos;
   - 06 Juros e encargos;
   - 07 Projeção e saída do crédito;
   - 08 Orçamentos;
   - 09 Polimento.
4. Disparar a Onda 0 do Marco A.

## Acréscimo ao Marco B (Yuri, 2026-10-01)

- Respostas às perguntas P11–P13 de `regras-de-negocio.md`: salário = entrada mensal fixa; cashback mensal = "Crédito em conta" pequeno; Pix para conta própria em outro banco que paga uma dívida = despesa "Dívidas".
- Pix pelo crédito é caso central. **Custo do Pix no crédito** entra no Marco B: casar cada Pix enviado na conta (principal) com as linhas "Pix no Crédito" do cartão (à vista ou soma das parcelas, pelo nome do favorecido e janela de datas) e mostrar no dashboard "quanto o Pix no crédito custou" no mês e por favorecido. Exemplo fictício: Pix de R$ 1.000,00 que vira R$ 1.090,00 no cartão custou 9%. Domínio: especialista-financeiro (B1); relatório e tool: backend/mcp (B2/B3); card no dashboard: frontend (B4).

## Acréscimo 2 ao Marco B: entidades com apelido (Yuri, 2026-10-01)

> "Precisamos memorizar o nome das entidades financeiras, sua classificação e possibilitar adicionar um apelido para identificar mais fácil: Uber, iFood ou a marmita aqui na frente."

- **Entidade** (`merchants`) = estabelecimento, pessoa ou empresa, com **apelido** (`display_name`), tipo, categoria padrão e notas. Várias grafias apontam para a mesma entidade por `merchant_aliases` (ex.: "Dl*Uberrides", "Dl *Uberrides", "Uber Uber *Trip" → "Uber"). O Pix no crédito (cartão) e o Pix enviado (conta) do mesmo favorecido caem na mesma entidade.
- A importação liga cada lançamento à entidade. Entidade nova nasce sem categoria, com o nome limpo.
- **Precedência da categoria:** manual no lançamento > categoria da entidade > regra > sem categoria. Trocar a categoria da entidade reclassifica os lançamentos dela (com undo).
- **MCP:** `list_merchants`, `update_merchant` (apelido, categoria, tipo, notas), `merge_merchants`, além das tools de categoria. Fluxo do Claude: listar as entidades sem categoria por gasto, propor apelido, categoria e merges, perguntar ao Yuri só o ambíguo e aplicar em lote.
- **Web:** em Lançamentos e no dashboard aparece o **apelido** (a descrição original fica como detalhe). Página **Entidades** (desktop primeiro): lista com apelido, categoria, total e quantidade, com edição de apelido e categoria.


## Fechamento (2026-10-01)

**Entregue**
- **Importação:** extratos Nubank (fatura CSV, conta CSV e OFX), idempotente, com o pagamento de fatura pareado como transferência e o saldo da conta ancorado no OFX.
- **Undo genérico** de importação, categorização e edições.
- **Entidades com apelido** e categoria padrão, merge de grafias, taxonomia em 2 níveis, regras e precedência manual > sistema > entidade > regra.
- **Relatórios:** resumo mensal, visão de 6 meses e custo do Pix no crédito.
- **MCP:** 31 tools, o prompt `organizar_financas` e as skills `/atualizar-financas` e `/organizar-financas`.
- **Web:** Visão geral com gráficos, Lançamentos com chip de categoria e Desfazer, Faturas e Entidades. Desktop primeiro, celular responsivo.
- **Produção:** os extratos reais foram importados e os totais conferem com o banco.

**Testes:** domain 806, contracts 12, mcp 48, api 244 (+20 opt-in), web 35 + 11 e2e. Tudo verde.

**Segurança:** sem achado crítico, alto ou médio nos dois marcos. Os baixos foram para o backlog (E3-B1); os exemplos com valores reais foram trocados por fictícios.

**Dívidas**
- Drill de backup (vem da 02).
- Senha do `postgres` vista numa transcrição (vem da 02).
- Depois de `transfers.unlink`, a perna `regular` mantém a categoria de sistema de transferência. Ajustar o contrato ou a regra.
- Undo de uma importação que criou uma entidade usada depois.
- Paginação de entidades por offset.
- Importar PDF.
- Resources MCP.
- O IaC não tem `watchPatterns`.
