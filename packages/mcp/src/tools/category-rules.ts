import {
  type ApplyCategoryRulesBody,
  type CategoryRule,
  CentsSchema,
  CivilDateSchema,
  endpoints,
  IdSchema,
  RULES_APPLY_MAX,
  RuleMatchTypeSchema,
  RuleSignSchema,
  StatementAccountKindSchema,
  type UpdateCategoryRuleBody,
  type UpsertCategoryRuleBody,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext, ToolInputError } from '../define-tool.ts';
import { sanitizeUntrustedText } from '../untrusted-text.ts';
import {
  CategoryRefOutSchema,
  compactCategoryRef,
  compactCategoryRefOrNull,
  IdInput,
  OperationIdOut,
  UNTRUSTED_NOTE,
} from './ledger-shared.ts';

const PATTERN_MAX_CHARS = 120;

const RuleOutSchema = z.object({
  id: IdSchema,
  category: CategoryRefOutSchema,
  matchType: RuleMatchTypeSchema,
  pattern: z
    .string()
    .describe(`Padrão normalizado (A-Z, 0-9, espaço). Derivado de extrato: ${UNTRUSTED_NOTE}`),
  sign: RuleSignSchema.nullable().describe(
    'negative = só saídas; positive = só entradas; null = ambos.',
  ),
  accountKind: StatementAccountKindSchema.nullable().describe(
    'Só este tipo de conta; null = qualquer.',
  ),
  priority: z.int().describe('Menor = avaliada antes.'),
});
type RuleOut = z.infer<typeof RuleOutSchema>;

function compactRule(rule: CategoryRule): RuleOut {
  return {
    id: rule.id,
    category: compactCategoryRef(rule.category),
    matchType: rule.matchType,
    pattern: sanitizeUntrustedText(rule.pattern, PATTERN_MAX_CHARS),
    sign: rule.sign,
    accountKind: rule.accountKind,
    priority: rule.priority,
  };
}

const RuleMutationOutSchema = z.object({
  rule: RuleOutSchema,
  created: z.boolean().describe('Só no upsert: false quando atualizou uma regra igual.'),
  operationId: OperationIdOut,
});

const PatternInput = z
  .string()
  .trim()
  .min(2)
  .max(PATTERN_MAX_CHARS)
  .describe(
    'Trecho da descrição (2–120 caracteres); a API normaliza (sem acento, maiúsculas, espaços ' +
      'simples). Ex.: "UBER" com prefix.',
  );
const MatchTypeInput = RuleMatchTypeSchema.describe(
  'equals = descrição inteira; prefix = começo (em fronteira de palavra); contains = trecho.',
);
const SignInput = RuleSignSchema.nullable().describe(
  'negative = só saídas (gastos); positive = só entradas; null = ambos.',
);
const AccountKindInput = StatementAccountKindSchema.nullable().describe(
  'checking (conta) ou credit_card (cartão); null = qualquer.',
);
const PriorityInput = z
  .int()
  .min(0)
  .max(10_000)
  .describe('Prioridade (padrão 100; menor = avaliada antes).');

export function registerCategoryRuleTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'list_category_rules',
    {
      title: 'Listar regras de categoria',
      description:
        'Use para ver as regras por padrão de descrição, em ordem de avaliação. Regras são ' +
        'secundárias: valem só para lançamento sem categoria manual e cuja entidade não tem ' +
        'categoria. Não altera nada.',
      inputSchema: z.object({
        categoryId: IdInput('da categoria, para filtrar').optional(),
      }),
      outputSchema: z.object({ items: z.array(RuleOutSchema) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ categoryId }, api) => {
      const res = await api.call(endpoints.categoryRulesList, {
        query: categoryId ? { categoryId } : {},
      });
      return { items: res.items.map(compactRule) };
    },
  );

  defineTool(
    ctx,
    'upsert_category_rule',
    {
      title: 'Criar regra de categoria',
      description:
        'Use só quando classificar a entidade (update_merchant) não resolve: descrições sem ' +
        'entidade ou um padrão que cobre várias entidades (ex.: prefixo de um órgão). Se já ' +
        'existe regra igual (matchType, padrão, sinal, conta), troca a categoria em vez de ' +
        'duplicar. Não mexe nos lançamentos existentes: depois rode apply_category_rules. ' +
        'Devolve a regra, created e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        categoryId: IdInput('da categoria de destino (assignable em list_categories)'),
        matchType: MatchTypeInput,
        pattern: PatternInput,
        sign: SignInput.default(null),
        accountKind: AccountKindInput.default(null),
        priority: PriorityInput.optional(),
      }),
      outputSchema: RuleMutationOutSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args, api) => {
      const body: UpsertCategoryRuleBody = {
        categoryId: args.categoryId,
        matchType: args.matchType,
        pattern: args.pattern,
        sign: args.sign,
        accountKind: args.accountKind,
        ...(args.priority === undefined ? {} : { priority: args.priority }),
      };
      const res = await api.call(endpoints.categoryRulesUpsert, { body });
      return { rule: compactRule(res.rule), created: res.created, operationId: res.operationId };
    },
  );

  defineTool(
    ctx,
    'update_category_rule',
    {
      title: 'Alterar regra de categoria',
      description:
        'Use para mudar categoria, padrão, sinal, conta ou prioridade de uma regra existente. ' +
        'Não reclassifica lançamentos: depois rode apply_category_rules com scope nonManual. ' +
        'Devolve a regra e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        ruleId: IdInput('da regra (de list_category_rules)'),
        categoryId: IdInput('da nova categoria').optional(),
        matchType: MatchTypeInput.optional(),
        pattern: PatternInput.optional(),
        sign: SignInput.optional(),
        accountKind: AccountKindInput.optional(),
        priority: PriorityInput.optional(),
      }),
      outputSchema: RuleMutationOutSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ ruleId, ...rest }, api) => {
      const body: UpdateCategoryRuleBody = {};
      for (const [key, value] of Object.entries(rest)) {
        if (value !== undefined) Object.assign(body, { [key]: value });
      }
      const res = await api.call(endpoints.categoryRulesUpdate, { params: { id: ruleId }, body });
      return { rule: compactRule(res.rule), created: res.created, operationId: res.operationId };
    },
  );

  defineTool(
    ctx,
    'delete_category_rule',
    {
      title: 'Apagar regra de categoria',
      description:
        'Use quando uma regra classifica errado. Soft delete; os lançamentos já categorizados ' +
        'por ela ficam como estão (rode apply_category_rules com scope nonManual para ' +
        'reavaliá-los). Devolve a regra e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({ ruleId: IdInput('da regra (de list_category_rules)') }),
      outputSchema: RuleMutationOutSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ ruleId }, api) => {
      const res = await api.call(endpoints.categoryRulesDelete, { params: { id: ruleId } });
      return { rule: compactRule(res.rule), created: res.created, operationId: res.operationId };
    },
  );

  defineTool(
    ctx,
    'apply_category_rules',
    {
      title: 'Aplicar regras de categoria',
      description:
        'Use depois de criar ou alterar regras, para reclassificar os lançamentos existentes. ' +
        'Nunca toca categoria manual nem lançamento cuja entidade tem categoria. Primeiro ' +
        'dryRun:true (padrão): devolve quantos mudariam (changed) por categoria. Depois ' +
        'dryRun:false com expectedCount = changed da prévia; se divergir, nada é gravado. ' +
        `Até ${RULES_APPLY_MAX} lançamentos por chamada (use from/to para fatiar). Devolve o ` +
        'operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        scope: z
          .enum(['uncategorized', 'nonManual'])
          .default('uncategorized')
          .describe(
            'uncategorized = só os sem categoria; nonManual = também reavalia os que vieram de ' +
              'regra (após editar/apagar regra).',
          ),
        from: CivilDateSchema.optional().describe('Data inicial (YYYY-MM-DD, inclusiva).'),
        to: CivilDateSchema.optional().describe('Data final (YYYY-MM-DD, inclusiva).'),
        ruleIds: z
          .array(IdSchema)
          .min(1)
          .max(200)
          .optional()
          .describe('Só estas regras (padrão: todas).'),
        dryRun: z
          .boolean()
          .default(true)
          .describe('true (padrão) só mostra o efeito; false grava (exige expectedCount).'),
        expectedCount: z
          .int()
          .nonnegative()
          .optional()
          .describe('Obrigatório com dryRun:false: o changed devolvido pela prévia.'),
      }),
      outputSchema: z.object({
        dryRun: z.boolean(),
        evaluated: z.int().nonnegative().describe('Lançamentos avaliados no escopo.'),
        changed: z
          .int()
          .nonnegative()
          .describe('Lançamentos que mudam (ou mudariam). Use como expectedCount.'),
        byCategory: z
          .array(
            z.object({
              category: CategoryRefOutSchema.nullable().describe(
                'Destino; null = deixou de casar e ficou sem categoria.',
              ),
              count: z.int().nonnegative(),
              totalCents: CentsSchema.describe('Σ dos valores com sinal, em centavos.'),
            }),
          )
          .describe('Por categoria de destino.'),
        operationId: OperationIdOut.nullable().describe('null em dryRun ou sem mudança.'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args, api) => {
      if (!args.dryRun && args.expectedCount === undefined) {
        throw new ToolInputError(
          'EXPECTED_COUNT_REQUIRED',
          'apply_category_rules com dryRun:false exige expectedCount.',
          'Chame antes com dryRun:true e repita com expectedCount = changed.',
        );
      }
      const body: ApplyCategoryRulesBody = { scope: args.scope, dryRun: args.dryRun };
      if (args.from) body.from = args.from;
      if (args.to) body.to = args.to;
      if (args.ruleIds) body.ruleIds = args.ruleIds;
      if (args.expectedCount !== undefined) body.expectedCount = args.expectedCount;
      const res = await api.call(endpoints.categoryRulesApply, { body });
      return {
        dryRun: res.dryRun,
        evaluated: res.evaluated,
        changed: res.changed,
        byCategory: res.byCategory.map((b) => ({
          category: compactCategoryRefOrNull(b.category),
          count: b.count,
          totalCents: b.totalCents,
        })),
        operationId: res.operationId,
      };
    },
  );
}
