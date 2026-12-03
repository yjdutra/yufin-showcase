# Memória — cybersecurity

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Decisão de produto: segurança mínima suficiente; não propor 2FA/TOTP, lockdown, chaveiro nem endurecimento extra. Só crítico/alto bloqueiam a etapa; médio/baixo vão ao backlog do modelo de ameaças. (2026-09-30)

## Convenções descobertas
- Vazamento de extrato real: gerar no scratchpad tokens dos CSV/OFX (FITID/UUID, ACCTID, CPF/CNPJ mascarado, descrições ≥ 14 chars, valores, nº do nome `NU_…`) e contar ocorrências em `git ls-files -co --exclude-standard`, mascarando a saída; BANKID `0260`, BRANCHID `1` e rótulos genéricos do Nubank ("Pagamento de fatura", "Crédito em conta", "Pix no Crédito") são falsos positivos. Na etapa 03 achou saldo e valor reais em docs/skill/journal: agregados reais também contam. (2026-10-01)

## Armadilhas conhecidas

- Cloudflare Access na frente do Railway é contornável pelo domínio `*.up.railway.app`, a menos que o app valide o JWT. (2026-09-30)
- Revisar também o dev server e proxies, não só o build de produção: o maior achado da Etapa 01 (A1, token servido pela LAN) estava no Vite. Sondar pela IP da LAN, comparando status e hash para distinguir conteúdo de fallback da SPA. (2026-09-30)
- Conferir logs de segredo em query string e em `req.url`, e buscar o token em scratchpads, transcripts `~/.claude` e histórico git (contar ocorrências, nunca exibir). (2026-09-30)
- gitleaks padrão só pega `NOME=valor` com palavra-chave: URL postgres com senha, `otpauth://`, `Bearer` em linha de comando e PHC passam (regras custom em `.gitleaks.toml`). Ele também ignora valores de sequência óbvia (`0123456789`, alfabeto): amostras de teste devem parecer aleatórias. (2026-10-01)
- `delete process.env.X` não limpa `/proc/self/environ`; `process.execve` (Node 24) limpa. (2026-10-01)
- Escopo de usuário do MCP (`mcp__yufin__*`) aparece em todos os subagentes sem `tools:`/`disallowedTools` restrito. (2026-10-01)
- `railway variable list` sem filtro expõe a senha do Postgres na transcrição: nunca rodar; para nomes usar `--json` e extrair só as chaves. (2026-10-01)
- O scratchpad é compartilhado entre os agentes da sessão: não apagar com glob. (2026-10-01)

- Dado real inclui o plano financeiro real (valores, metas, nomes de entidade): tende a vazar via plano da etapa (`docs/etapas/`) e exemplos em descrição de tool MCP; conferir esses dois lugares primeiro. (2026-10-01)
- Dado real do Pluggy vaza como contagens absolutas e composição de investimentos (regras-de-negocio "Medido", comentários de código, journal; E5-B1, reincidente): conferir também UUIDs (item/client id são UUID v4) no working tree e em `git log -p --all`, descontando snapshots do Drizzle. (2026-10-01)

## Decisões vigentes

- `env.example` (sem ponto) é o arquivo de exemplo, só placeholders; `.env*` fica ignorado e com deny de Read (A4, decisão de projeto). (2026-09-30)
- Papel `yufin_app` sem TRUNCATE/ALTER já resolve o resíduo "dono contorna triggers" (Etapa 02). Login web só com senha é risco aceito (R1 no modelo de ameaças). (2026-10-01)
