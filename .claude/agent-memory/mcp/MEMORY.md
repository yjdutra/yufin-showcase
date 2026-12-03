# Memória — mcp

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Objetivo do produto: o usuário envia faturas e o Claude organiza via MCP; as tools existem para esse fluxo. (2026-09-30)

## Convenções descobertas

- Erro que não é ApiError/ContractError vira `INTERNAL` com mensagem fixa; mensagens da API passam por `sanitizeUntrustedText` antes de ir ao `isError`. (2026-09-30)
- Bearer roda em `onRequest` (depois de Host/Origin) para recusar antes de ler o corpo. (2026-09-30)
- Um arquivo por grupo de endpoints em `src/tools/<grupo>.ts`, exportando `register<Grupo>Tools(ctx)`, registrado em `server.ts`; tools novas entram em `docs/arquitetura/mcp-tools.md` e o teste `listTools` compara lista ordenada. (2026-10-01)
- Tool de ação sem desfazer (ex. `revoke_web_sessions`, tabela fora da auditoria) diz isso na descrição, com `destructiveHint:true`. (2026-10-01)
- Tool que agrega chamadas sem abortar: `toolErrorBody` + `isUnexpectedError` + `ctx.onUnexpectedError` por item (ex. `import_statements`, 1 `imports.create` por arquivo). (2026-10-01)
- Mutação em lote: `dryRun` obrigatório (sem padrão) e `expectedCount` conferido antes de gravar (`undo_operation`, `apply_category_rules`); `registerPrompt` aceita `argsSchema: z.object` com opcionais. (2026-10-01)
- Exemplos em skills/descrições usam nomes e valores fictícios (nunca de extrato). Corpo de `/mcp` limita 4 MiB. (2026-10-01)
- Contratos do backend mudam durante a onda paralela: reler os arquivos antes do typecheck final. (2026-10-01)

- Campo monetário de entrada em reais leva sufixo `Reais` (`amountReais`, `targetReais`); saída segue em centavos. (2026-10-01)
- Substituição inteira (`update_plan`, meta da Caixinha): a tool exige todos os campos e a descrição manda ler antes. Texto multilinha escrito pelo Claude usa `sanitizeMultilineText` (senão o ciclo get → update apaga as quebras). (2026-10-01)
- Descrições de tool e skills só com exemplos fictícios: valor real do plano foi parar numa descrição (E4-B1). (2026-10-01)
- Tool que consulta serviço externo (Pluggy) leva `openWorldHint: true`; status de integração ganha `health` + `hint` derivados no MCP para a skill ramificar sem interpretar códigos; avisos que podem citar texto de extrato são sanitizados e truncados (`warningsOmitted`). (2026-10-01)

## Armadilhas conhecidas

- SDK v2 devolve falha de validação de input como `isError` (não erro JSON-RPC) e aplica defaults do Zod antes do callback; `z.stringbool()` em query de contrato exige passar a string `'true'|'false'`. (2026-10-01)
- Importar pelo MCP de prod exige o conteúdo inteiro na chamada: arquivos grandes, 1 por chamada; conferir `entries/sumCents` com `parseStatement` local. (2026-10-01)

- SDK v2 2.2.0: `registerTool` com genéricos abertos não resolve `InferOutput` (cast em `defineTool`); `outputSchema` não é validado quando `isError: true`. (2026-09-30)
- Com `legacy: 'stateless'`, GET e DELETE em `/mcp` dão 405. (2026-09-30)
- Host do `/mcp` é anti-rebinding, não controle de acesso; allowlist em forma canônica WHATWG, sem porta. (2026-09-30)
- Enum de contrato fixo dentro de tool (ex. `z.enum(['ofx_ledgerbal','manual'])`) quebra a saída quando o contrato ganha valor (`pluggy`): importar o schema de `@yufin/contracts`. (2026-10-01)

## Decisões vigentes
