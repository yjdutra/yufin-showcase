# ADR 0005 — PostgreSQL + Drizzle ORM 0.45; PGlite em dev e testes

Status: **Aceito**, 2026-09-30 · Etapa 01

## Contexto

Precisamos de um banco relacional com transações, triggers e `jsonb` (auditoria, ADR 0006), mas queremos dev e testes sem Docker e baratos (estratégia de testes: lógica testável sem banco; integração em banco em memória).

## Decisão

- **PostgreSQL** em produção (Railway, driver `pg` 8.23). **PGlite** 0.5.8 (Postgres em WASM) em dev (arquivo em `.data/dev`) e nos testes (em memória).
- `openDb(cfg)`: usa `pg` quando há `DATABASE_URL`; senão PGlite em `PGLITE_DIR`. Devolve `{ db, driver: 'pg'|'pglite', close() }`. Em produção, `DATABASE_URL` é obrigatória (`loadConfig` falha sem ela). SIGTERM fecha o PGlite para não corromper o arquivo.
- **Drizzle ORM 0.45.3**, só o query builder core (sem Relational Query Builder), para facilitar a migração ao Drizzle 1.0. drizzle-kit 0.31.11 gera SQL em `apps/api/drizzle/`.
- `runMigrations(handle)` programático com `drizzle-orm/node-postgres/migrator` ou `drizzle-orm/pglite/migrator`. Com PGlite, migra no boot; em produção, via `preDeploy`.
- Migrations customizadas (`drizzle-kit generate --custom`) **precisam de `--> statement-breakpoint` entre cada comando**: o PGlite usa protocolo estendido e não aceita múltiplos comandos num único statement.
- **Nada exclusivo do PG 18** (o PGlite 0.5 é PG 18, o Railway pode não ser): ex. `uuidv7()` nativo proibido; ids gerados na app (ADR 0007).
- Migrations no padrão expand/contract; backup antes de deploy com migration (Etapa 02).

## Alternativas descartadas

- **Prisma**: engine separada, migrations e tipos gerados, pior encaixe com triggers e SQL manual.
- **Kysely**: bom query builder, mas sem gerador de migrations; Drizzle cobre os dois.
- **Docker/Postgres local em dev e testes**: custo de setup e tempo de teste maiores.

## Consequências

- Os testes de integração rodam em PGlite em memória, sem serviços externos.
- **Risco:** incompatibilidade Drizzle 0.45 × PGlite 0.5. O smoke de migrate + trigger no início da T6 cobre; fallback: PGlite 0.4.6.
- **Risco:** divergência de comportamento PGlite × Postgres real (event triggers não disparam no PGlite; ver ADR 0006). Recursos novos do Postgres entram só após verificação nos dois.
- Sem RQB, joins são escritos no core builder (um pouco mais verboso).
