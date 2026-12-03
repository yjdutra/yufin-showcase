# Memória — arquiteto

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Simplicidade acima de endurecimento: segurança mínima suficiente (HTTPS, senha, Bearer no MCP); não desenhar camadas extras. (2026-09-30)

## Convenções descobertas

- Tabela fora da auditoria por trigger exige ADR e entrada em `UNAUDITED_TABLES` (hoje só `auth_sessions`, ADR 0010). (2026-10-01)
- Roadmap renumerado de novo em 2026-10-01: 04 Plano e metas, 05 Sincronização Pluggy (feita, ADR 0017), 06 Limites visíveis (feita), 07 Faturas, 08 Gastos fixos, 09 Juros, 10 Projeção, 11 Polimento; docs antigos podem citar a numeração antiga. Biome ignora `docs/`: `pnpm check` não valida markdown. (2026-10-01)

- Ampliar enum de contrato usado como entrada em outro pacote quebra o typecheck dele: ampliar o tipo e recusar o valor por `refine` (ex.: `StatementAccountKindSchema` vs `AccountKindSchema` com `savings`). (2026-10-01)


## Armadilhas conhecidas

- Mudança de escopo (entidades com apelido) mudou contratos no meio da etapa: ADR separado por decisão (0012 livro-razão, 0015 entidades/categorias) em vez de inflar o antigo; atualizar `visao-geral.md` junto. (2026-10-01)

## Decisões vigentes

- ADR 0012 livro-razão (`kind` decide a contabilidade), 0013 importação idempotente (chave `v1:`+JSON da tupla, limite 5000 linhas), 0014 undo genérico (`UNDOABLE_TABLES`, sem undo de undo, `delete` no audit_log = `NOT_UNDOABLE`), 0015 entidades e categorias (categoria efetiva gravada, `category_source manual|system|merchant|rule`). (2026-10-01)
- ADR 0016 plano/metas/Caixinha: teto em vigor = linha viva mais específica; "a partir de M" fecha em M−1, apaga as não pontuais futuras e preserva as pontuais; Caixinha = `accounts.kind savings` com saldo = snapshot ± fluxos `reserve` posteriores. (2026-10-01)
- ADR 0010 (auth web) foi revisado em 2026-09-30: só senha, sem TOTP/lockdown; passkeys ficam para depois do domínio próprio (o RP ID muda). ADR 0011 = produção no Railway, papel `yufin_app`; config do Railway por IaC. (2026-10-01)
- Sincronização Pluggy (ADR 0017): estado técnico da sync fica em operação própria `sync.status` não desfazível; dentro da `sync.run` bloquearia o undo (UNDO_CONFLICT) na execução seguinte. (2026-10-01)
