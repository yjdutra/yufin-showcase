# ADR 0008 — Autenticação single user e caller interno não forjável

Status: **Aceito**, 2026-09-30 · Etapa 01 (decisão D2 do Yuri)

## Contexto

Um único usuário, dois tipos de cliente: o navegador (web) e o Claude Code (MCP). O canal registrado na auditoria (`web|mcp|cli|system`) precisa vir da credencial, nunca de algo que o cliente possa informar. O MCP chama a API in-process (ADR 0004), então a API precisa saber que a chamada veio do MCP autenticado sem abrir uma porta para requisições externas.

## Decisão

- **MCP: Bearer.** Token com ≥ 32 bytes aleatórios (base64url, ≥ 43 chars), gerado por `pnpm mcp:token` (imprime `YUFIN_TOKEN` e `MCP_TOKEN_SHA256` uma única vez). O servidor guarda **só o hash SHA-256** (`MCP_TOKEN_SHA256`, até 2 separados por vírgula, para rotacionar sem downtime).
  - Ponto único de verificação: `createMcpCredentialVerifier(hashes)` (o `verifyMcpCredential` do plano). Aceita só `Authorization: Bearer <token>` no header (query string ignorada), compara com `timingSafeEqual` contra **todos** os hashes, nunca loga o token. `AuthInfo = { token: '[redacted]', clientId: 'claude-code#<8 hex do hash>', scopes: ['yufin:all'] }`. Falha → 401 com `WWW-Authenticate: Bearer realm="yufin"`.
  - Sem hash configurado, `/mcp` responde **503** (nunca fica aberto). Em produção o hash é obrigatório.
  - Em dev, o token fica em `.claude/settings.local.json` → `env.YUFIN_TOKEN` (fora do git); o `.mcp.json` versionado só referencia `${YUFIN_TOKEN}`.
- **`/api` deny-by-default:** hook `onRequest` (auth-gate); rota sem `config.auth === 'public'` e sem caller → 401. Teste percorre todas as rotas, inclusive com header forjado `x-yufin-channel: mcp`.
- **Caller interno via `AsyncLocalStorage`:** `createInternalApiClient(app, caller)` executa `app.inject` dentro de `internalCaller.run(caller, ...)`. O auth-gate só aceita a store quando a requisição é de fato um inject (`'_lightMyRequest' in req.raw`). Não há header envolvido: requisição externa nunca obtém o canal `mcp`. A única origem da store é `makeApiClient`, chamado após o `verify` do Bearer. O módulo não é exportado para fora da API.
- **Web (Etapa 02):** senha (argon2id em env) + TOTP, sessão server-side em Postgres, cookie `__Host-yufin_session` (`HttpOnly; Secure; SameSite=Strict`), 30 dias absolutos / 7 de inatividade, sem cadastro. `/api` não aceita Bearer vindo de fora. **A parte web passa ao ADR 0010**, que a detalha e prevalece em caso de divergência.
- `/mcp` valida `Host` e `Origin` (403 quando inválidos), conforme a spec.

## Alternativas descartadas

- **Header interno (`x-yufin-channel`) para marcar chamadas do MCP**: forjável por qualquer cliente externo.
- **JWT**: expiração e chaves sem benefício para um usuário com token revogável por rotação de hash.
- **OAuth no MCP agora**: só necessário para claude.ai/app mobile; etapa opcional futura, trocando apenas o verificador.

## Consequências

- Trocar a autenticação do MCP (OAuth) mexe só no verificador e no plugin, não nas tools.
- **Risco:** o ALS pode não se propagar por `app.inject` ou `_lightMyRequest` pode mudar em versão futura do light-my-request. Validado no início da T8 e coberto por teste. **Fallback:** segredo aleatório por processo (32 bytes, só em memória) enviado em header pelo transporte inject e comparado em tempo constante.
- Logs com redact de `authorization` e `cookie`, sem corpo de requisição.
