# ADR 0015 — Entidades com apelido, categorias em 2 níveis e categoria efetiva gravada no lançamento

Status: **Aceito**, 2026-10-01 · Etapa 03 (Marco B) · Complementa o ADR 0012

## Contexto

O Yuri quer "mandar as faturas e que o agente organize". Nos extratos reais, a mesma loja aparece com várias grafias ("Dl*Uberrides", "Uber Uber *Trip"), e o mesmo favorecido aparece no Pix no crédito (cartão) e no Pix enviado (conta). O plano original (regras sobre a descrição como mecanismo principal) não dá apelido nem junta grafias. O Yuri pediu entidades com apelido ("Uber, iFood ou a marmita aqui na frente").

## Decisão

- **Tabelas** (migration `0006_categories`; UUIDv7, `version`, `deleted_at`, `yufin_attach_audit` e `UNDOABLE_TABLES`):
  - `merchants(display_name, kind business|person|government|unknown, category_id?, notes?, is_essential, merged_into_id?)`: a **entidade**, com apelido, tipo, categoria padrão e notas.
  - `merchant_aliases(key UNIQUE, merchant_id)`: grafia → entidade. `key` vem de `merchantKey(description, accountKind)` do domínio, não de `normalizeDescription().key`: Pix, TED nominal e Pix recebido viram `PIX:<NOME>` (a pessoa é a mesma nas duas contas). Estorno e IOF são linhas de sistema e apontam para a entidade da compra (só ligam se a chave já existir; não criam entidade). UNIQUE sem filtro de `deleted_at`, para a reimportação reviver o alias apagado por undo.
  - `categories(parent_id?, key?, name, kind expense|income|transfer|debt|fee, system_key?, color, icon, is_essential, sort_order)`: 2 níveis; `key` = chave estável da taxonomia (`CATEGORY_TAXONOMY`, 86 categorias semeadas na 0006 numa operação `system`, `categories.seed`, `NOT_UNDOABLE`); `system_key` não nulo = categoria de sistema, imutável. `color` é token (`cat-1…6`, `cat-neutral`, `interest`), nunca hex; `icon` vem de uma lista fechada do Lucide (`CATEGORY_ICONS`).
  - `category_rules(category_id, match_type equals|prefix|contains, pattern, sign?, account_kind?, priority)`: casam sobre `description_norm` (`matchRule`). **Secundárias** à entidade.
  - `transactions` ganha `merchant_id?`, `category_id?`, `category_source manual|system|merchant|rule` e `category_rule_id?` (CHECK: `category_id` nulo ⇔ `category_source` nulo; `category_rule_id` só com `rule`).
- **Categoria efetiva gravada no lançamento** (denormalizada), resolvida por `resolveCategory` (puro, `services/category-domain.ts`) com a precedência **manual > sistema forte (IOF → encargos) > entidade > regra > sistema fraco (estorno sem compra, transferências) > sem categoria**. Manual nunca é sobrescrita. **Só `regular` recebe categoria de usuário**; `transfer` e `debt_movement` recebem só a de sistema (informativa). Atribuível = viva, sem filhas vivas e `kind` fora de `transfer|debt`.
- **Recalculada na escrita**, sob o mesmo advisory lock da importação (`lockLedger`): importação (liga entidades; chave nova cria entidade sem categoria, com o nome limpo), `merchants.update/bulkUpdate/merge`, `transactions.categorize` (`remember` grava na entidade, ou cria regra `equals` se não houver entidade), `categoryRules.apply`, `transactions.update` (kind) e `transfers.link/unlink`.
- **Merge** (`merchants.merge`, com dryRun): aliases e lançamentos vão para o alvo; as origens vão para soft delete com `merged_into_id`; alvo sem categoria herda a da 1ª origem. `suggestMerchantMerges` (domínio) propõe; o Claude decide.
- **Backfill no boot** (`backfillCategorization`, `main.ts`): liga e categoriza lançamentos sem entidade ou categoria (os de antes da 0006) numa operação `system`/`merchants.backfill`. Simula antes; sem pendência não grava; falha só loga e não derruba o boot.
- **Relatórios** (só leitura, funções puras do domínio sobre linhas carregadas pela API): `reports.monthly` (`monthlySummary`: só `regular`; `fee` conta em gastos; entrada sem categoria fica pendente, não é receita), `reports.overview` (N meses até `until`) e `reports.pixCreditCost` (casa o Pix enviado na conta com as linhas "Pix no Crédito" do cartão, janela de 31 dias por parcela; carrega **todas** as linhas, inclusive de faturas futuras, e filtra o mês depois).

## Alternativas descartadas

- **Regras como mecanismo principal** (`list_transaction_groups` + `createRules`): não dá apelido nem junta grafias e favorecido nas duas contas.
- **Categoria calculada na leitura** (join entidade → regra a cada consulta): filtro por categoria e relatórios reavaliariam a precedência; a manual precisa ser gravada de qualquer forma.
- **Alias pela chave normalizada da descrição**: difere em Pix, estorno e IOF e quebraria a entidade da pessoa.

## Consequências

- Todo caminho de escrita que muda entidade, regra, `kind` ou pareamento precisa chamar `recategorize`; esquecer um deixa categoria velha (cobrir em teste de API).
- Trocar a categoria da entidade reclassifica os lançamentos não manuais dela, com undo.
- Undo de uma importação que criou a entidade a apaga mesmo que importações seguintes a usem (mesmo caso da conta); a reimportação restaura.
- Lista de entidades pagina por offset (ordena por |total|, um agregado).
