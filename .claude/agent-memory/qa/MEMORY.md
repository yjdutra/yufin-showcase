# Memória — qa

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)

## Convenções descobertas

- Bug de produto achado no fechamento vira `it.fails` (vermelho quando corrigirem; depois trocar por `it.each`); no Playwright, `test.fail`. (2026-09-30)
- Contagem de migrations em teste lê `drizzle/meta/_journal.json`, não número fixo. (2026-09-30)
- Teste de papéis do Postgres (`ensureAppRole`, `assertLeastPrivilege`) é opt-in com Docker: `pnpm --filter @yufin/api test:pg` (`E2E_PG=1`); rodar antes de deploy que mexa em migrations/app-role/main. (2026-10-01)
- `inject({ remoteAddress })` isola baldes de rate limit/throttle por teste; `res.cookies` do light-my-request traz os atributos do Set-Cookie; CSRF por Origin só se testa com `listen`. (2026-10-01)
- Segredo em log: `auth-log.test.ts` sobe o `main.ts` real em subprocesso e inspeciona o log. (2026-10-01)
- e2e web: senha gerada no `playwright.config.ts` guardada em `process.env` (workers herdam o env do runner e recarregam a config); porta livre aleatória. (2026-10-01)
- Vetor de teste que parece segredo (RFC) precisa de `// gitleaks:allow` ou derruba o gitleaks do CI. (2026-10-01)
- API: `createTestDbFactory({ seed })` importa fixtures uma vez e `clone()` por teste (0,4 s contra 2,1 s de boot); `nubankFixture()` só lê `packages/domain/test/fixtures/nubank/` (sintéticas; nunca extrato real em teste). (2026-10-01)
- Sob `test:etapa` API e e2e rodam juntos: `apps/api/vitest.config.ts` com hook 60 s/teste 30 s (`beforeAll` de PGlite passava de 10 s). (2026-10-01)
- e2e com dados usa a 2ª API do `playwright.config.ts` (`E2E_DATA_PORT`, banco próprio; shell/auth exigem banco vazio); portas aleatórias em 20000–29999 e distintas (fora da faixa efêmera, `listen(0)` concorrente deu "webServer exited early"); login/POST via `page.request` precisam do header `origin` (CSRF). (2026-10-01)
- Teste que lista tools/tabelas compara com a fonte (`createYufinMcp`, `_journal.json`), não número/lista fixos; FK para `operations` faz TRUNCATE dar 0A000 antes do trigger YF002 (aceitar os dois códigos). (2026-10-01)

- Conta/operação semeada por migration (Caixinha, `accounts.seedSavings`) quebra testes que esperam `accountsList` vazio ou "só canal mcp": filtrar seeds. (2026-10-01)
- `undo_operation` no MCP exige `dryRun` explícito e `expectedCount` da prévia. Para testar 400 do servidor, o client tipado valida antes: usar `defineEndpoint({ ...ep, body: z.unknown() })`. (2026-10-01)
- e2e que depende de "hoje" usa mês fechado das fixtures e meta de entidade (`categorize.e2e` mexe nas categorias). (2026-10-01)
- Ao mudar rótulo/navegação, grep nos e2e por `getByRole` do texto antigo (`Menu da conta` virou `Menu` em < 1024 e quebrou shell/auth). (2026-10-01)
- Playwright com PWA: `serviceWorkers: 'block'` no `test.use` faz o `page.route` enxergar a API; mock de resposta deve ser validado pelo schema do contrato (campo novo fora do mock cai em erro silencioso e a tela usa o fallback). (2026-10-01)
- O webServer do Playwright herda `process.env` do shell: zerar no `playwright.config.ts` variáveis de integração externa (`PLUGGY_*`), senão a sync real liga no e2e. (2026-10-01)
- Sync: o diff de fatura do arquivo só remove linha exclusiva do arquivo; `withoutExternal` só importa para linha de arquivo adotada pelo Pluggy (confirmar por mutação). Lacuna aceita: advisory lock entre processos só com Postgres real. (2026-10-01)
- e2e de mês corrente sem depender do relógio: simular `budgets/status` (`month`/`today` do mês das fixtures) e também `GET /api/budgets`, senão `/plano` mostra só "Nenhum plano ainda". Segmento listrado da barra: `rect[clip-path][fill^="url(#"]` (o `pattern` também aparece na legenda). (2026-10-01)

## Armadilhas conhecidas

- Playwright deixa `main.ts` de e2e órfão (NODE_ENV=test) após rodar: conferir e matar pelo PID. (2026-10-01)

- e2e em massa com 404 de `sw.js` = outra sessão rodando `vite build`/playwright em `apps/web`: repetir isolado antes de culpar o produto. (2026-10-01)
- Asserções de `counts` de importação mudam quando entram `merchantsCreated`/`categorized`: fixtures de teste do `ledger-api` precisam acompanhar. (2026-10-01)
- Em teste, `x.map((v) => -v)` gera `-0` e quebra `toEqual`: usar `negateCents`. (2026-09-30)
- Trigger `BEFORE UPDATE` por linha só dispara se houver linha: teste de YF002 precisa de registro prévio. (2026-09-30)
- Fastify tem parser de `text/plain`; o 415 em `/api` vem do guard de CSRF/JSON da API (vale também para inject), não do Fastify. (2026-10-01)
- Zod 4 sem `jitless` gera violação de CSP `eval` a cada carga: `csp.e2e.ts` exige zero violações. (2026-10-01)

## Decisões vigentes
