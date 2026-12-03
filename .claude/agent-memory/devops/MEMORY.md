# Memória — devops

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Preferência de comunicação: instruções curtas, um passo por vez ("rode X; vai aparecer Y; faça Z"), comando único quando possível (`pnpm prod:setup`). Sem chaveiro. (2026-09-30)

## Convenções descobertas

- pnpm 12: `allowBuilds` (não `onlyBuiltDependencies`) e `minimumReleaseAge: 1440` em `pnpm-workspace.yaml`; não aceita `-s` antes do script. (2026-09-30)
- Biome 2.5: `linter.rules.preset` (não `recommended`); Tailwind em CSS é `css.parser.tailwindDirectives`; `.claude` e `docs` ficam ignorados porque `--write` os reformata. (2026-09-30)
- Railway é configurado por IaC em `.railway/railway.ts` (SDK npm `railway`); `checkSuites: true` = Wait for CI. (2026-10-01)
- Variável nova no Railway = `railway variable set KEY --stdin` (`pnpm prod:setup <passo>`); `preserve()` no `railway.ts` só protege existente, não cria; `config apply` não é necessário para criar. Passo `pluggy` fica fora do modo "tudo" (depende do `pnpm pluggy:setup` interativo). (2026-10-01)

## Armadilhas conhecidas

- `minimumReleaseAge` bloqueia releases do dia, inclusive transitivas: fixar a versão anterior. (2026-09-30)
- `turbo --filter=...[ref]` ignora mudança só na raiz fora de `globalDependencies` (tsconfig.base, vitest.config, pnpm-workspace); `@yufin/web` depende de `@yufin/api` para o e2e rodar ao mudar a API. `--filter=pkg...` = pkg + dependências; dependentes: `--filter=...pkg`. (2026-09-30)
- `rsync`/cópia do repo para experimento leva `.claude/settings.local.json` (token): excluir `.claude/` e `.env*`. (2026-09-30)
- `railway.json` (config-as-code) NÃO foi aplicado no 1º deploy (preDeploy/healthcheck nulos, app caiu sem o papel `yufin_app`); por isso IaC. No `railway.ts` variáveis precisam de `preserve()`: sem isso `railway config plan` apaga todas e desconecta o repo. (2026-10-01)
- `railway config apply` e gravação de segredos no Railway são bloqueados pelo classificador de permissões para o agente: o mantenedor executa. (2026-10-01)
- Railway CLI: `railway variable set KEY --stdin` grava sem expor o valor; NUNCA `railway variable list` sem filtro (expôs a senha do Postgres; a tabela quebra linhas e sed não mascara). Listar nomes: `--json` + extrair só as chaves. (2026-10-01)
- Dockerfile: `COPY a/package.json a/src dest/` achata `src` (um COPY por destino); `import.meta.resolve`/`require.resolve` de `@yufin/*/package.json` falha (exports sem package.json). (2026-10-01)
- O preDeploy chama `loadConfig` completo: todas as variáveis de produção têm de existir antes do 1º deploy. (2026-10-01)
- `docker exec` não enxerga o `process.env` do app (checagem de env apagado não funciona assim). (2026-10-01)
- gitleaks ignora achados com sequência óbvia mesmo em regra custom; autoteste em `scripts/gitleaks-selftest.sh` roda no `pnpm check`. (2026-10-01)
- Script interativo via `pnpm`: readline sobre o stdin repassado encerra sem esperar (`pluggy:setup` falhava); ler `/dev/tty` em raw mode. (2026-10-01)

## Decisões vigentes

- `NODE_ENV=production` fixo na imagem; `PUBLIC_ORIGIN` = domínio do Railway (senão o Host público toma 403 no `/mcp`). (2026-09-30)
- O Claude Code tem dois MCPs: `yufin` (prod, escopo de usuário, token no header via `prod:setup`) e `yufin-dev` (projeto, `YUFIN_DEV_TOKEN`); mudou config de MCP, reiniciar o Claude Code. (2026-10-01)
- Dependabot cobre docker e github-actions (sem npm, por causa do `minimumReleaseAge`). (2026-10-01)
