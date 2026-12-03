import {
  type Category,
  CategoryColorSchema,
  CategoryIconSchema,
  CategoryKindSchema,
  type CreateCategoryBody,
  endpoints,
  IdSchema,
  type UpdateCategoryBody,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';
import {
  boolQuery,
  categoryLabel,
  IdInput,
  OperationIdOut,
  sanitizeName,
} from './ledger-shared.ts';

/** Categoria compacta para o modelo: sem timestamps; com rótulo "Grupo › Filha" e `assignable`. */
export const CategoryOutSchema = z.object({
  id: IdSchema,
  name: z.string(),
  label: z.string().describe('Nome com o grupo, ex.: "Alimentação › Restaurantes".'),
  parentId: IdSchema.nullable().describe('Grupo (1º nível); null quando é um grupo.'),
  key: z.string().nullable().describe('Chave estável da taxonomia; null nas criadas pelo Yuri.'),
  kind: CategoryKindSchema.describe(
    'expense e fee (encargos) contam como gasto; income como receita; transfer e debt não ' +
      'entram em nenhum e nunca são atribuídas a lançamentos.',
  ),
  systemKey: z.string().nullable().describe('Categoria de sistema (imutável); null nas comuns.'),
  assignable: z
    .boolean()
    .describe('Pode ser usada em categorize_transactions, update_merchant e regras.'),
  color: CategoryColorSchema,
  icon: CategoryIconSchema,
  isEssential: z.boolean().describe('Essencial (aluguel, contas de consumo).'),
  sortOrder: z.int(),
  deleted: z.boolean(),
});
export type CategoryOut = z.infer<typeof CategoryOutSchema>;

const ASSIGNABLE_KINDS = new Set(['expense', 'income', 'fee']);

function compactCategory(category: Category, parentName: string | null): CategoryOut {
  return {
    id: category.id,
    name: sanitizeName(category.name),
    label: categoryLabel(category.name, parentName),
    parentId: category.parentId,
    key: category.key,
    kind: category.kind,
    systemKey: category.systemKey,
    assignable: ASSIGNABLE_KINDS.has(category.kind) && category.deletedAt === null,
    color: category.color,
    icon: category.icon,
    isEssential: category.isEssential,
    sortOrder: category.sortOrder,
    deleted: category.deletedAt !== null,
  };
}

/** Rótulo de uma categoria avulsa: busca o nome do grupo só se ela tiver pai. */
async function withParentName(category: Category, api: ToolContext['api']): Promise<CategoryOut> {
  if (category.parentId === null) return compactCategory(category, null);
  const list = await api.call(endpoints.categoriesList, { query: { includeDeleted: 'true' } });
  const parent = list.items.find((c) => c.id === category.parentId);
  return compactCategory(category, parent?.name ?? null);
}

const MutationOutSchema = z.object({ category: CategoryOutSchema, operationId: OperationIdOut });

const NameInput = z.string().trim().min(1).max(60);

export function registerCategoryTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'list_categories',
    {
      title: 'Listar categorias',
      description:
        'Use antes de categorizar, para pegar o id da categoria certa. Devolve a taxonomia em ' +
        'ordem de exibição (cada grupo seguido das filhas), com rótulo "Grupo › Filha", natureza ' +
        '(expense, income, fee, transfer, debt), se é de sistema e se é atribuível (assignable). ' +
        'Prefira a filha mais específica; crie categoria nova só se nenhuma servir. Não altera nada.',
      inputSchema: z.object({
        includeDeleted: z
          .boolean()
          .default(false)
          .describe('true inclui categorias apagadas (soft delete).'),
      }),
      outputSchema: z.object({ items: z.array(CategoryOutSchema) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ includeDeleted }, api) => {
      const res = await api.call(endpoints.categoriesList, {
        query: { includeDeleted: boolQuery(includeDeleted) },
      });
      const nameById = new Map(res.items.map((c) => [c.id, c.name]));
      return {
        items: res.items.map((c) =>
          compactCategory(c, c.parentId === null ? null : (nameById.get(c.parentId) ?? null)),
        ),
      };
    },
  );

  defineTool(
    ctx,
    'create_category',
    {
      title: 'Criar categoria',
      description:
        'Use quando nenhuma categoria existente servir (confira list_categories antes). Com ' +
        'parentId cria uma filha (2º nível) que herda natureza, cor e ícone do grupo; sem ' +
        'parentId cria um grupo. Não há 3º nível nem filha de grupo de sistema. Devolve a ' +
        'categoria e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        name: NameInput.describe('Nome (1–60 caracteres), único no mesmo nível.'),
        parentId: IdInput('do grupo (1º nível); omita para criar um grupo').optional(),
        kind: z
          .enum(['expense', 'income'])
          .optional()
          .describe('Só para grupo: expense (padrão) ou income. Filha herda do grupo.'),
        color: CategoryColorSchema.optional().describe(
          'Cor (token): cat-1…cat-5 para gastos, cat-6 para receitas, cat-neutral, interest. ' +
            'Filha herda do grupo se omitida.',
        ),
        icon: CategoryIconSchema.optional().describe(
          'Ícone (nome do lucide, lista fechada). Filha herda do grupo se omitido.',
        ),
        isEssential: z
          .boolean()
          .default(false)
          .describe('true para gasto essencial (aluguel, contas de consumo).'),
        sortOrder: z
          .int()
          .min(0)
          .max(10_000)
          .optional()
          .describe('Ordem de exibição no nível (padrão: no fim).'),
      }),
      outputSchema: MutationOutSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args, api) => {
      const body: CreateCategoryBody = { name: args.name, isEssential: args.isEssential };
      if (args.parentId) body.parentId = args.parentId;
      if (args.kind) body.kind = args.kind;
      if (args.color) body.color = args.color;
      if (args.icon) body.icon = args.icon;
      if (args.sortOrder !== undefined) body.sortOrder = args.sortOrder;
      const res = await api.call(endpoints.categoriesCreate, { body });
      return { category: await withParentName(res.category, api), operationId: res.operationId };
    },
  );

  defineTool(
    ctx,
    'update_category',
    {
      title: 'Alterar categoria',
      description:
        'Use para renomear, mover de grupo, recolorir, trocar o ícone ou marcar como essencial ' +
        'uma categoria. Categoria de sistema não muda. Informe só os campos que mudam. Devolve a ' +
        'categoria e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        categoryId: IdInput('da categoria (de list_categories)'),
        name: NameInput.optional().describe('Novo nome (1–60 caracteres).'),
        parentId: IdSchema.nullable()
          .optional()
          .describe('Novo grupo (id); null promove a grupo. A natureza segue o grupo novo.'),
        color: CategoryColorSchema.optional().describe('Nova cor (token).'),
        icon: CategoryIconSchema.optional().describe('Novo ícone (lista fechada).'),
        isEssential: z.boolean().optional().describe('Essencial (aluguel, contas de consumo).'),
        sortOrder: z.int().min(0).max(10_000).optional().describe('Ordem de exibição no nível.'),
      }),
      outputSchema: MutationOutSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ categoryId, ...rest }, api) => {
      const body: UpdateCategoryBody = {};
      for (const [key, value] of Object.entries(rest)) {
        if (value !== undefined) Object.assign(body, { [key]: value });
      }
      const res = await api.call(endpoints.categoriesUpdate, { params: { id: categoryId }, body });
      return { category: await withParentName(res.category, api), operationId: res.operationId };
    },
  );

  defineTool(
    ctx,
    'delete_category',
    {
      title: 'Apagar categoria',
      description:
        'Use só quando o Yuri pedir para apagar uma categoria. Soft delete. Lançamentos, ' +
        'entidades e regras dela vão para reassignTo (mesma natureza); sem reassignTo, ' +
        'lançamentos e entidades ficam sem categoria e as regras são apagadas. Grupo com filhas ' +
        'vivas é recusado (apague ou mova as filhas antes). Devolve quantos lançamentos, ' +
        'entidades e regras foram afetados e o operationId (desfaça tudo com undo_operation).',
      inputSchema: z.object({
        categoryId: IdInput('da categoria a apagar'),
        reassignTo: IdInput(
          'da categoria que recebe os lançamentos e entidades; omita para deixá-los sem categoria',
        ).optional(),
      }),
      outputSchema: MutationOutSchema.extend({
        transactionsAffected: z.int().nonnegative().describe('Lançamentos que mudaram.'),
        merchantsAffected: z
          .int()
          .nonnegative()
          .describe('Entidades que tinham esta categoria como padrão.'),
        rulesDeleted: z.int().nonnegative().describe('Regras apagadas (sem reassignTo).'),
        rulesMoved: z.int().nonnegative().describe('Regras movidas para reassignTo.'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ categoryId, reassignTo }, api) => {
      const res = await api.call(endpoints.categoriesDelete, {
        params: { id: categoryId },
        query: reassignTo ? { reassignTo } : {},
      });
      return {
        category: await withParentName(res.category, api),
        operationId: res.operationId,
        transactionsAffected: res.transactionsAffected,
        merchantsAffected: res.merchantsAffected,
        rulesDeleted: res.rulesDeleted,
        rulesMoved: res.rulesMoved,
      };
    },
  );
}
