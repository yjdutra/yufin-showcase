# Memória — especialista-financeiro

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Objetivo do produto: enviar faturas e o agente organizar. (2026-09-30)
- Pix no crédito é um caso central do produto (o custo dele importa); "Crédito em conta" pequeno tende a ser cashback e depósitos mensais grandes, salário. (2026-10-01)

- Caixinha Nubank é a reserva (com meta); metas por categoria e por entidade. (2026-10-01)

## Convenções descobertas

- Padrão novo de linha que não pode mudar chave v1 entra como kind sem chave constante (`RESERVE_PATTERNS` em `normalize.ts`), testado depois de Pix/transferência. (2026-10-01)
- Números do plano real (tetos, metas) nunca em testes/docs: só fictícios. (2026-10-01)

- Ciclo default: mês civil, vencimento dia 08 (≡ `dueMinusDays(7)`). Plataforma fica na chave de idempotência (`IFOOD X`). `normalizeDescription` é idempotente: limpar documentos antes da pontuação e filtrar tokens também no recuo (fast-check achou documentos colados). (2026-10-01)
- Pix no crédito parcelado: 1ª parcela do cartão datada até ~25 dias após o Pix (janela de 31 dias, não 10); com mesma data no cartão, o Pix mais antigo tem custo maior. Validado contra extratos reais. (2026-10-01)
- Identificador da conta Nubank não é único (perna "Valor adicionado…" e Pix enviado compartilham id; OFX traz `<uuid>:reversal`). `PIX:<NOME>` vale também para TED nominal e Pix recebido. (2026-10-01)
- Exemplos em docs/skills/testes: só valores e nomes fictícios; nunca saldo, pagamento ou nome de terceiro reais (achado do cybersecurity). (2026-10-01)
- Biome `--write` reformata e invalida o estado lido dos arquivos: reler antes de editar. (2026-10-01)

- Invariantes de `Money`: `Cents` nunca é `-0` (`isCents(-0)=false`, `cents(-0)` normaliza); `allocate` é simétrico para total negativo; `diffDays(a,b)=a−b`. (2026-09-30)
- Extratos reais em `docs/extratos/` (fora do git/Docker) servem para validar parsers e [a confirmar]. Fatura de cartão CSV `date,title,amount`: valor com vírgula ("8,46"), positivo = gasto, arquivo `Nubank_AAAA-MM-DD.csv` com data = vencimento da fatura. Conta CSV `Data,Valor,Identificador,Descrição`: dd/mm/aaaa, ponto decimal, UUID estável (= FITID do OFX). Também há OFX e PDF. Nunca copiar conteúdo para docs/memória. (2026-10-01)
- Pluggy x CSV/OFX (detalhe em `regras-de-negocio.md` §5a): data do cartão = `billPostDate`; vencimento/fechamento das bills em meia-noite UTC (não converter); sinal pelo `type`; Pix no crédito e IOF vêm 1 centavo acima do CSV; conta adota 100% por data SP + valor exatos. (2026-10-01)
- Teto mensal: parcela k≥2 de compra passada é `committedCents` e consome o teto (1/N é compra nova); estorno com k≥2 abate parcelas antigas, sem parcela abate as novas. Teto no pai e na filha conta só o pai. `freeWithinBudgetsCents` exige a lista de categorias (pai). (2026-10-01)

## Armadilhas conhecidas

- `addMonths` com clamp não é associativa: parcelas somam `k` meses a partir da data-base, nunca encadeiam. (2026-09-30)
- Seção "Medido" e comentários de código com contagens reais absolutas do Pluggy vazam dado real (E5-B1): registrar só proporções. (2026-10-01)

## Decisões vigentes

- Resíduo de parcela: nas séries reais com valores diferentes a 1ª parcela é 1 centavo maior (compatível com `allocate`); resíduo ≥ 2 centavos não observado. (2026-10-01)
- Pagamento de fatura com diferença ≤ 10 centavos (para mais ou menos) conta como quitado (`INVOICE_PAYMENT_TOLERANCE_CENTS`). Entrada sem categoria é pendente, não receita. (2026-10-01)
