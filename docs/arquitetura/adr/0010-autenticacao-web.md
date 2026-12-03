# ADR 0010 — Autenticação web: sessão server-side, argon2id + TOTP, CSRF e anti-força-bruta

Status: **Aceito**, 2026-09-30 · Etapa 02 (sessão 30 d/7 d decidida pelo Yuri; detalha a parte web do ADR 0008) · **Revisado em 2026-09-30: login só com senha** (seção ao final; prevalece sobre o texto original onde divergir)

## Contexto

A partir da Etapa 02 o app fica na internet, em `*.up.railway.app`, que está sempre acessível (ADR 0002). Há um usuário só, então não existe cadastro, recuperação por e-mail nem conta a enumerar. As ameaças que importam são força bruta, CSRF e roubo de sessão. Para um usuário único, um DoS que só bloqueie o próprio Yuri é aceitável se reiniciar o serviço resolver.

## Decisão

- **Credenciais em env.** `WEB_PASSWORD_HASH` é argon2id em formato PHC estrito (m ≥ 19456, t ≥ 2; gerado com m=65536, t=3, p=1). `WEB_TOTP_SECRET` é base32 com ≥ 32 chars. As duas vêm de `pnpm auth:setup`, que recusa rodar sem TTY para que os segredos nunca passem por uma transcrição. O hash usa `crypto.argon2` nativo (Node ≥ 24.7), com fallback `@node-rs/argon2` no mesmo PHC. TOTP via `otpauth`: SHA1, 6 dígitos, 30 s, janela ±1.
- **Login em uma chamada.** `POST /api/auth/login {password, totp}` (pública). Os dois fatores são sempre verificados. Qualquer falha dá `401 INVALID_CREDENTIALS` com corpo idêntico. **Anti-replay:** o step TOTP aceito é gravado em `auth_sessions.totp_step` (`UNIQUE`) e precisa ser maior que o máximo já usado. Violação = 401.
- **Sessão server-side** em `auth_sessions`. O cookie leva um token de 32 bytes em base64url. O banco guarda só o sha256 do token, além de `credential_fp`: 16 hex de sha256(hash da senha + `\n` + segredo TOTP). A função pura `isSessionValid(row, now, fp)` exige: 30 d absolutos, 7 d de inatividade, fp igual ao atual e sessão não revogada. Trocar a senha ou o TOTP muda o fp e derruba todas as sessões. `last_seen_at` é atualizado no máximo a cada 5 min. Cookie em prod: `__Host-yufin_session; Path=/; Secure; HttpOnly; SameSite=Strict`. Em dev (http na LAN): `yufin_session` sem `Secure`. O `sessionCaller` do auth-gate produz `{ channel: 'web', actor: 'web#<sessionId>' }`.
- **CSRF**, em três camadas:
  1. `SameSite=Strict`.
  2. Mutações vindas da rede exigem `Origin` igual a `PUBLIC_ORIGIN`. Em dev, sem `PUBLIC_ORIGIN`, o host do `Origin` precisa ser igual a `Host`. Caso contrário: 403 `ORIGIN_REJECTED`.
  3. Corpo só em `application/json` (senão 415).

  As camadas valem também para o login (login CSRF). Chamadas via inject (MCP) ficam isentas. No Vite, o proxy usa `changeOrigin: false`.
- **Força bruta**, tudo em memória:
  - `@fastify/rate-limit`: 10/min por IP no login e 30/min no resto de `/api/auth/*`.
  - `LoginThrottle` por IP: a partir de 5 falhas seguidas, bloqueio de 60 s × 2^(n−5), com **teto de 15 min**. Um sucesso zera o contador.
  - Disjuntor global: mais de 50 falhas por hora fecham o login por 15 min.
  - Semáforo do argon2: 2 simultâneos e fila de 4. O excedente recebe 429 com `Retry-After`.

  O IP do cliente depende do `trustProxy` (ADR 0011).
- **`auth_sessions` fica fora da auditoria por trigger (exceção ao ADR 0006).**
  - Sessão não é dado de negócio nem é reversível: um undo de login não faz sentido.
  - O touch periódico encheria o `audit_log` de ruído.
  - O before/after copiaria hashes de token para um log append-only que não pode ser expurgado.
  - A própria linha já é o registro: `created_at`, `revoked_at`, `revoked_reason`, `revoked_by` (canal), `ip`, `user_agent`.

  O teste de catálogo declara `UNAUDITED_TABLES = ['auth_sessions']`. Qualquer outra exceção exige ADR.
- **Encerramento.**
  - `POST /api/auth/logout`: só canal web, idempotente.
  - `POST /api/auth/sessions/revoke {scope: 'all'|'others'}`: o escopo `others` com caller `mcp` dá 400.
  - Tool MCP `revoke_web_sessions` (escopo `all`): é a saída de emergência para celular perdido. O MCP não faz login nem cria sessão.
  - `GET /api/auth/session` (pública) responde sempre 200 com `SessionState` e apaga cookie inválido.
  - `/api/*` responde com `Cache-Control: no-store`.
  - Os logs nunca levam senha, código, token ou cookie. Uma falha gera `warn {ip, reason}`.

## Alternativas descartadas

- **Login em dois passos (senha → TOTP)**: revela qual fator acertou e exige estado intermediário.
- **JWT ou cookie assinado stateless**: não dá para revogar sem lista negra. Sessão em Postgres é trivial para um usuário.
- **Throttle em Postgres/Redis**: sobreviveria a reinícios, mas custa uma escrita por falha ou mais uma peça. O serviço tem um processo só.
- **Token CSRF sincronizador**: com mesma origem, SameSite=Strict + Origin + JSON já cobrem o caso sem estado extra.
- **Passkeys (WebAuthn) agora**: resistem a phishing, mas o RP ID muda ao sair de `*.up.railway.app` e exigem fluxo de registro e de recuperação. **Futuro**, depois do domínio próprio, possivelmente substituindo o TOTP.

## Consequências

- **DoS aceito:** um atacante pode manter o login fechado em ciclos de 15 min. Reiniciar o serviço destrava, e o MCP continua funcionando porque usa outra credencial.
- Para perda do celular ou do TOTP há dois caminhos: rodar `auth:setup` de novo e trocar as variáveis (o fp muda e todas as sessões caem), ou chamar `revoke_web_sessions` pelo MCP.
- Login e revogação não aparecem no `audit_log`. O rastro fica em `auth_sessions` e nos logs.
- **Risco:** `crypto.argon2` ainda é experimental (mitigado pelo fallback no mesmo formato). TOTP não resiste a phishing (passkeys no futuro).

## Revisão 2026-09-30: login só com senha

**Motivo:** decisão do Yuri. O YuFin é de uso individual e a prioridade é entregar funcionalidade com segurança proporcional. O segundo fator (código do celular) e o fechamento global do login custavam atrito diário e podiam trancar o próprio Yuri do lado de fora.

**O que muda** (prevalece sobre as seções acima):

- **Credencial:** só `WEB_PASSWORD_HASH` (argon2id PHC, mesmas regras). `WEB_TOTP_SECRET` deixa de existir; se ainda estiver no ambiente, é ignorada. Sem o hash, o login responde 503 como antes.
- **Login:** `POST /api/auth/login {password}`. Senha errada dá `401 INVALID_CREDENTIALS` ("Senha incorreta."). Sai o anti-replay: a migration `0004_drop_totp_step` remove a coluna `auth_sessions.totp_step` e sua `UNIQUE`; a sessão é criada com um `INSERT` simples (sem advisory lock).
- **Fingerprint:** `credential_fp` = 16 hex de sha256(hash PHC da senha). Trocar a senha (novo hash, novo salt) derruba todas as sessões. Ao publicar esta revisão o fp muda uma vez e as sessões abertas caem.
- **Força bruta:** ficam o `@fastify/rate-limit` (10/min por IP no login, 30/min no resto de `/api/auth/*`), o `LoginThrottle` por IP (teto de 15 min) e o semáforo do argon2. **Saem o disjuntor global (50 falhas/h) e o lockdown de 24 h / até reiniciar.**
- **`pnpm auth:setup`:** pede a senha duas vezes sem eco (mín. 12 caracteres) e gera o hash. Sem `--railway`, imprime `WEB_PASSWORD_HASH='…'` para o `.env` de dev. Com `--railway`, grava direto no serviço `yufin` (`railway variable set WEB_PASSWORD_HASH --stdin --service yufin --skip-deploys`, na raiz do repositório) sem imprimir o hash. Saem `--label`, QR e as dependências `otpauth`/`uqr`.

**Consequências:**

- **Risco aceito (baixo):** o login vale só pela senha. Com a senha vazada, o atacante entra (o TOTP era a barreira). Mitigação: senha forte e exclusiva, throttle por IP, sessão revogável pelo MCP (`revoke_web_sessions`) e troca de senha derrubando todas as sessões. Registrado em `docs/seguranca/modelo-de-ameacas.md`.
- Força bruta distribuída (muitos IPs) não tem mais teto global; contra uma senha forte de ≥ 12 caracteres em argon2id isso é inviável na prática.
- O DoS de usuário único fica menor: sem disjuntor, um atacante só bloqueia o próprio IP.
- Passkeys continuam como evolução futura (depois do domínio próprio).
