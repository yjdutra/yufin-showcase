# Journal — Portfolio: memórias neutras para repositório público

Início: 2026-10-02 · Tarefa pontual (não é etapa)

---

## [curador] Neutralização das memórias

- **Feito:** reescritas as memórias de arquiteto, backend, cybersecurity, devops, especialista-financeiro, frontend, mcp, orquestrador e ui-ux (qa e curador já neutros). Julgamentos sobre o Yuri e citações literais viraram preferências/decisões de produto em tom neutro; hábitos financeiros pessoais, marcos e detalhes do plano real foram removidos ou generalizados; contagens reais ("42/42", "5 séries") viraram descrição qualitativa.
- **Exemplo:** "Não entende instruções longas/técnicas: um passo por vez..." → "Preferência de comunicação: instruções curtas, um passo por vez (...), comando único quando possível."
- **Journals (`etapa-*.md`):** varredura por irritação, desabafo e citações pessoais; nada encontrado (as ocorrências do grep eram falsos positivos técnicos). Nenhum journal alterado.
- **URL de produção:** nenhum host nas memórias (só o padrão genérico `*.up.railway.app` em cybersecurity).

## [mcp] Link do dashboard sem domínio fixo nas skills

- **Feito:** `StatusSchema` ganhou `dashboardUrl: z.url().nullable()` (`packages/contracts/src/endpoints/system.ts`); a rota `system.status` preenche com `config.publicOrigin ?? null` (`apps/api/src/routes/system.ts`); a descrição de `get_status` (`packages/mcp/src/tools/system.ts`) e `docs/arquitetura/mcp-tools.md` citam o campo. Skills `atualizar-financas` (2) e `organizar-financas` (1): "Veja em <dashboardUrl do get_status>", passo 1 guarda o campo e regra "null → omitir a linha".
- **Testes ajustados à forma:** `packages/contracts/src/client.test.ts`, `packages/mcp/test/helpers/fake-api.ts` (`sampleStatus` com `https://yufin.example.com`), `packages/mcp/test/server.test.ts` (chaves do outputSchema), `apps/api/test/http.test.ts` (`dashboardUrl: t.config.publicOrigin ?? null`).
- **Decisões:** campo no topo do status (não em `app`), obrigatório e nullable, para o modelo ramificar sem adivinhar.
- **Pendências:** nenhuma ocorrência do host real restante no `git grep` (só placeholders `yufin.up.railway.app`/`*.up.railway.app` e o template em `scripts/prod-setup.mjs`).
- **Candidatos à memória:** endereços públicos nunca entram em skill/doc; o Claude lê o link de `get_status.dashboardUrl` (null no dev).
