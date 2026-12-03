# ADR 0017 — Sincronização diária pelo MeuPluggy: adoção por `external_id`, modo aditivo e agendador in-process

Status: **Aceito**, 2026-10-01 · Etapa 05 · Complementa os ADRs 0013, 0014 e 0016

## Contexto

O teste do MeuPluggy (etapa 04) aprovou o Open Finance como canal: a conta casa 100% por valor, o cartão ~94% por `billPostDate` + valor, e as faturas e as Caixinhas vêm com saldo. O Yuri quer os gastos entrando sozinhos, todo dia, sem duplicar o histórico jun–set já importado por CSV/OFX, com desfazer, e com os arquivos ainda funcionando como reserva. Um serviço, uma réplica no Railway, sem fila.

## Decisão

- **Identidade externa:** `transactions.external_source` (`'pluggy'` | nulo) + `external_id` (id da transação no Pluggy), UNIQUE parcial `(account_id, external_source, external_id) WHERE external_id IS NOT NULL`, **sem** filtro de `deleted_at` (mesma regra do ADR 0013: linha apagada pelo usuário não volta; `undo`/`import_replaced` é restaurada). Migration `0008_sync` também amplia os CHECKs: `import_batches.format` e `balance_snapshots.source` ganham `'pluggy'`.
- **Adoção, nunca duplicação:** lançamento do Pluggy sem `external_id` conhecido é casado (`planAdoption`, domínio puro) com uma linha viva da mesma conta ainda sem `external_id`: 1º passe por data + valor com ordinal entre repetidos; 2º passe (só candidato único) por valor com tolerância de dias, parâmetro do domínio calibrado no JSON real local. A linha adotada ganha o `external_id` e **mantém** data, descrição, entidade e categoria do arquivo. Sem par → insere. O inverso vale para arquivos: a importação de CSV/OFX adota linhas `pluggy` sem `idempotency_key` pelo mesmo critério antes de inserir.
- **Sempre `additive` na sync:** insere, adota, restaura ou atualiza; **nunca** remove por ausência e nunca usa a "fatura por diff". Atualização só quando a linha veio do Pluggy (lote `format = 'pluggy'`) e o valor ou a descrição mapeada mudou; linha adotada só recebe valor novo, com aviso. A "fatura por diff" do arquivo não remove linha com `external_id`. Categoria `manual` nunca é sobrescrita (ADR 0015).
- **Fatura:** com `billId`, pelo vencimento da bill casado à fatura do mesmo ciclo (vencimento 08–10); sem `billId`, fatura aberta por `invoiceCycleFor(billPostDate)`. Totais da bill só geram aviso de divergência; o total continua derivado (ADR 0012).
- **Uma execução = uma operação desfazível** (`sync.run`) com seu `import_batches` (`format: pluggy`, contagens `inserted/adopted/updated/restored/unchanged/skippedUserDeleted`), snapshots `pluggy` (saldo da corrente; Caixinha = soma dos investimentos ativos) e `accounts.credit_limit_cents`. Canal derivado do caller (ADR 0008): `web` (botão), `mcp` (`sync_now`), `system` com `actor: pluggy-sync` (agendador). `dryRun` não grava nada.
- **Janela:** desde a última sincronização bem-sucedida − 10 dias; na primeira, desde o **corte 2026-06-01** (início do histórico por arquivo). Linha anterior ao corte é ignorada.
- **Estado em `settings`** (chave `sync.pluggy`, auditada): última execução, resultado, código de erro (enum, nunca texto cru do Pluggy), próxima execução, `consentExpiresAt` e o mapa conta Pluggy → conta YuFin (resolvido na 1ª execução: uma corrente, o cartão principal, a única `savings`; ambíguo → erro). Falha ou execução sem mudança grava só o estado, numa operação `sync.status` separada (sem lote nem `sync.run`).
- **Agendador in-process** (single replica): timer em `main.ts`, com `clock` injetável, às 07:00, 13:00 e 19:00 de São Paulo, e 2 min após o boot se a última execução tiver mais de 8 h. Concorrência: mutex em memória por execução + `pg_try_advisory_xact_lock` na transação de escrita (cobre a sobreposição de containers no deploy); lock ocupado → `SYNC_RUNNING` (409), sem esperar. A busca HTTP acontece fora da transação.
- **Segredo só em env:** `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `PLUGGY_ITEM_ID`, opcionais. A API key do Pluggy (curta) vive só em memória. Nada disso vai a log, erro, resposta ou `audit_log`. Sem as variáveis: agendador desligado, `POST /api/sync/run` → 503 `SYNC_DISABLED`, `GET /api/sync/status` → 200 com `enabled: false` (a web mostra o estado vazio).
- **Arquivos como reserva:** `import_statements` segue igual; adoção nos dois sentidos impede duplicar.

## Alternativas descartadas

- **Dedupe por hash de conteúdo** entre Pluggy e CSV: descrição e data diferem (~12% do cartão, ±1 dia na conta).
- **Fatura por diff na sync**: o Pluggy não traz parcelas futuras nem é completo nas sobras; apagaria linhas do arquivo.
- **Webhook do Pluggy**: superfície pública nova e segredo de assinatura; 3 execuções por dia bastam.
- **Cron do Railway / worker separado**: segundo serviço e segunda credencial de banco sem ganho para um usuário.
- **Segredo em `settings`**: entraria no `audit_log` e nos backups.

## Consequências

- Desfazer uma sync com o agendador ligado: a próxima execução restaura as linhas (`deleted_reason = 'undo'`). Para tirar de vez, apagar o lançamento (`user`).
- As sobras do cartão (Pix no crédito, encargos, IOF, estornos) dependem do 2º passe; o que não casar dentro de uma fatura já importada por arquivo vira aviso `possibleDuplicate` para o Claude revisar.
- A frescura dos dados depende da atualização do item pelo próprio MeuPluggy; a sync não força refresh do item.
- Toda execução grava ao menos o estado: ~3 operações `system` pequenas por dia no `audit_log`.
- Mais de uma réplica exigiria mover o agendador para fora do processo (novo ADR).
