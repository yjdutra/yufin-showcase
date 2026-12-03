# ADR 0003 — Contratos Zod e cliente tipado próprio (`defineEndpoint`)

Status: **Aceito**, 2026-09-30 · Etapa 01

## Contexto

Web e MCP consomem a mesma API. Nenhuma superfície pode inventar formato próprio: request, response e erro precisam ser definidos uma vez, validados em runtime e tipados em compile time. O MCP também precisa de JSON Schema (`outputSchema`) derivado dos mesmos schemas.

## Decisão

- `packages/contracts` (~150 linhas de infraestrutura, depende só de `zod` 4):
  - `defineEndpoint({ id, method, path: '/api/...', params?, query?, body?, response, successStatus?, auth: 'public'|'authenticated', summary })`.
  - `createApiClient(transport).call(endpoint, input)`: monta path/query, envia, **valida a resposta com Zod** e converte o corpo de erro em `ApiError { status, code, details? }`. Resposta fora do contrato vira `ContractError`.
  - Transportes: `fetchTransport` (web, `credentials: 'same-origin'`) e `injectTransport(inject)` (MCP, in-process via `app.inject`).
  - Formato único de erro: `ApiErrorBody = { error: { code, message, details? } }`.
  - Primitivos: `CentsSchema = z.int()`, `CivilDateSchema = z.iso.date()`, `IdSchema = z.uuidv7()`, `ChannelSchema = z.enum(['web','mcp','cli','system'])`.
  - Registro `endpoints` (`as const`); na Etapa 01: `system.health` (público) e `system.status` (autenticado).
- Na API, `registerEndpoint(app, endpoint, handler)` registra a rota com `fastify-type-provider-zod` (params/query/body/response) e grava `auth`/`endpointId` em `config` para o auth-gate.
- Error handler: validação → 400 `VALIDATION`; `ApiError` → seu status; resto → 500 `INTERNAL` sem stack nem SQL; 404 em `/api/*` → `NOT_FOUND`.
- **Sem `transform` em schemas de resposta**: o type provider serializa via encode e o MCP precisa gerar JSON Schema.

## Alternativas descartadas

- **oRPC**: v2 ainda em beta na data da decisão.
- **ts-rest**: suporte a Zod 4 ainda em RC.
- **Codegen a partir de OpenAPI**: passo de build extra e tipos gerados que se desatualizam.

## Consequências

- Uma mudança de contrato quebra o typecheck em todos os consumidores ao mesmo tempo (é o objetivo).
- `contracts` não depende de `domain`; brand types (`Cents`, `CivilDate`) são aplicados nas bordas da API.
- Mantemos código próprio pequeno em vez de uma dependência; se crescer demais, reavaliar oRPC estável num ADR novo.
- Toda capacidade de negócio nasce com endpoint em `contracts` + rota + tool MCP na mesma etapa.
