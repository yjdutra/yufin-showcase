# ADR 0004 — Servidor MCP (SDK v2) stateless, in-process, chamando a API via inject

Status: **Aceito**, 2026-09-30 · Etapa 01

## Contexto

O Claude Code tem controle total dos dados pelo MCP (D2: só Claude Code, Bearer). As regras de negócio, a validação e a auditoria não podem ser duplicadas: o MCP deve passar pelos mesmos caminhos que a web. Spec MCP 2026-07-28, transporte Streamable HTTP.

## Decisão

- `packages/mcp` é **biblioteca** montada na API em `/mcp` (serviço único, ADR 0002):
  - `createYufinMcp({ api: ApiClient, version })` cria o `McpServer` e registra as tools.
  - `defineTool(server, name, { title, description, inputSchema, outputSchema, annotations }, run)`: devolve sempre `structuredContent` + o mesmo JSON em `content[0].text`; converte `ApiError` em `isError` com `{ code, message }`.
  - `yufinMcpPlugin` (Fastify): `createMcpHandler(..., { legacy: 'stateless' })` + `toNodeHandler` (`@modelcontextprotocol/server` 2.2.0, `@modelcontextprotocol/node` 2.1.0). `hostHeaderValidation`/`originValidation` de `@modelcontextprotocol/fastify` 2.0.0 no `onRequest` (403). Bearer no `preHandler` (ADR 0008). Handler faz `reply.hijack()` e entrega `req.raw` ao handler Node.
  - **Stateless**: um `McpServer` por requisição, construído com o `ApiClient` daquela credencial. Sem sessão, sem estado em memória.
- As tools **só chamam a API** pelo `ApiClient` tipado com `injectTransport` (`app.inject`), passando por roteamento, validação Zod, auth-gate, regra e `withOperation`. O MCP nunca importa o banco.
- A API injeta `makeApiClient = (auth) => createInternalApiClient(app, { channel: 'mcp', actor: auth.clientId })` (ADR 0008).
- Etapa 01: tool `get_status` (`readOnlyHint`, `idempotentHint`, `outputSchema = StatusSchema`) → `GET /api/status`.

## Alternativas descartadas

- **Processo MCP separado chamando a API por HTTP**: mais um serviço, mais um segredo e latência de rede sem benefício.
- **MCP acessando o banco direto**: duplicaria regras e contornaria validação e auditoria.
- **Transporte stateful com sessões**: estado em memória sem necessidade para um cliente único.

## Consequências

- Uma única fonte da verdade para regras; o canal `mcp` na auditoria vem da credencial, não do cliente.
- Custo de `app.inject` por tool call (serialização JSON local) é desprezível para um usuário.
- Saídas estruturadas com `outputSchema` reduzem a superfície de prompt injection vinda de extratos (texto de terceiros nunca vira prosa).
- Exceção à regra "MCP só pela API" exige ADR próprio.
- **Risco:** `AsyncLocalStorage` precisa se propagar através de `app.inject` (validado no início da T8; fallback no ADR 0008).
