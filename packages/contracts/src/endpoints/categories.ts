import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { IdSchema } from '../primitives.ts';
import { InstantSchema } from './ledger-shared.ts';

/**
 * Natureza da categoria (taxonomia do domínio). `expense` e `fee` (encargos) entram em gastos;
 * `income` em receitas; `transfer` e `debt` (movimento de dívida) em nenhum dos dois e nunca são
 * atribuídas a um lançamento `regular`.
 */
export const CategoryKindSchema = z.enum(['expense', 'income', 'transfer', 'debt', 'fee']);
export type CategoryKind = z.infer<typeof CategoryKindSchema>;

/**
 * Chave de cor (token do design system, nunca hex). `cat-6` fica para receitas; `cat-neutral` para
 * sistema/"Outros"; `interest` para encargos. As filhas herdam a cor do grupo.
 */
export const CATEGORY_COLORS = [
  'cat-1',
  'cat-2',
  'cat-3',
  'cat-4',
  'cat-5',
  'cat-6',
  'cat-neutral',
  'interest',
] as const;
export const CategoryColorSchema = z.enum(CATEGORY_COLORS);
export type CategoryColor = z.infer<typeof CategoryColorSchema>;

/**
 * Lista fechada de ícones (nomes de export do `lucide-react`; a mesma de `CATEGORY_ICONS` em
 * `@yufin/domain`). O frontend mapeia o nome para o import estático e cai em `Tag` se não
 * reconhecer.
 */
export const CATEGORY_ICONS = [
  'ArrowLeftRight',
  'Banknote',
  'Beer',
  'Bike',
  'BookOpen',
  'Bone',
  'Briefcase',
  'Building2',
  'Bus',
  'Car',
  'CarFront',
  'CarTaxiFront',
  'CircleEllipsis',
  'CircleHelp',
  'CirclePlus',
  'Clapperboard',
  'Cloud',
  'Coins',
  'CreditCard',
  'Croissant',
  'Droplet',
  'Dumbbell',
  'FileText',
  'Flame',
  'Fuel',
  'Gamepad2',
  'Gift',
  'GraduationCap',
  'Hammer',
  'HandCoins',
  'HeartHandshake',
  'HeartPulse',
  'House',
  'KeyRound',
  'Landmark',
  'Laptop',
  'Layers',
  'Package',
  'PartyPopper',
  'PawPrint',
  'Percent',
  'PiggyBank',
  'Pill',
  'Plane',
  'QrCode',
  'Receipt',
  'RotateCcw',
  'School',
  'Scissors',
  'Shield',
  'ShieldPlus',
  'Shirt',
  'ShoppingBag',
  'ShoppingCart',
  'Smartphone',
  'Sofa',
  'Soup',
  'Sparkles',
  'SquareParking',
  'Stethoscope',
  'Tag',
  'Ticket',
  'Tv',
  'Users',
  'Utensils',
  'UtensilsCrossed',
  'Wallet',
  'Wifi',
  'Wrench',
  'Zap',
] as const;
export const CategoryIconSchema = z.enum(CATEGORY_ICONS);
export type CategoryIcon = z.infer<typeof CategoryIconSchema>;

/**
 * Categoria (2 níveis: grupo → categoria). `key` estável da taxonomia (`grupo` ou `grupo.filha`;
 * `null` nas criadas pelo usuário). `systemKey` não nulo = categoria de sistema (`transferencia`,
 * `movimento_divida`, `encargos.*`, `estornos`, `a_classificar`): imutável e fora do seletor da web;
 * `encargos.*`, `estornos` e `a_classificar` podem ser atribuídas pelo Claude.
 */
export const CategorySchema = z.object({
  id: IdSchema,
  /** `null` no 1º nível (grupo). */
  parentId: IdSchema.nullable(),
  key: z.string().nullable(),
  name: z.string(),
  kind: CategoryKindSchema,
  systemKey: z.string().nullable(),
  color: CategoryColorSchema,
  icon: CategoryIconSchema,
  /** Essencial (aluguel, contas de consumo): usado na auditoria de juros. */
  isEssential: z.boolean(),
  /** Ordem de exibição dentro do nível. */
  sortOrder: z.int(),
  deletedAt: InstantSchema.nullable(),
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
});
export type Category = z.infer<typeof CategorySchema>;

/** Referência compacta (no item de lançamento, entidade e relatórios). */
export const CategoryRefSchema = z.object({
  id: IdSchema,
  name: z.string(),
  parentId: IdSchema.nullable(),
  /** Nome do grupo (1º nível), quando a categoria é de 2º nível. */
  parentName: z.string().nullable(),
  kind: CategoryKindSchema,
  systemKey: z.string().nullable(),
  color: CategoryColorSchema,
  icon: CategoryIconSchema,
});
export type CategoryRef = z.infer<typeof CategoryRefSchema>;

export const ListCategoriesQuerySchema = z.object({
  /** Inclui as apagadas (soft delete). Padrão: não. */
  includeDeleted: z.stringbool().default(false),
});
export type ListCategoriesQuery = z.input<typeof ListCategoriesQuerySchema>;

/** Ordem: grupos por `sortOrder`, cada grupo seguido das filhas por `sortOrder`. */
export const CategoryListSchema = z.object({ items: z.array(CategorySchema) });
export type CategoryList = z.infer<typeof CategoryListSchema>;

export const CategoryIdParamsSchema = z.object({ id: IdSchema });

const CategoryNameSchema = z.string().trim().min(1).max(60);

/**
 * Nova categoria. Com `parentId`, nasce no 2º nível e herda `kind` (e `color`/`icon`, se omitidos)
 * do grupo. Grupo de sistema, 3º nível ou nome repetido no mesmo nível → erro
 * (`CATEGORY_INVALID` / `CATEGORY_DUPLICATE`).
 */
export const CreateCategoryBodySchema = z.object({
  name: CategoryNameSchema,
  parentId: IdSchema.nullable().default(null),
  /** Só no 1º nível (padrão `expense`); no 2º nível vem do grupo. */
  kind: z.enum(['expense', 'income']).optional(),
  color: CategoryColorSchema.optional(),
  icon: CategoryIconSchema.optional(),
  isEssential: z.boolean().default(false),
  sortOrder: z.int().min(0).max(10_000).optional(),
});
export type CreateCategoryBody = z.input<typeof CreateCategoryBodySchema>;

/** Categoria de sistema → 409 `CATEGORY_SYSTEM`. Mover de grupo mantém o `kind` do novo grupo. */
export const UpdateCategoryBodySchema = z
  .object({
    name: CategoryNameSchema.optional(),
    parentId: IdSchema.nullable().optional(),
    color: CategoryColorSchema.optional(),
    icon: CategoryIconSchema.optional(),
    isEssential: z.boolean().optional(),
    sortOrder: z.int().min(0).max(10_000).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: 'Informe ao menos um campo.',
  });
export type UpdateCategoryBody = z.input<typeof UpdateCategoryBodySchema>;

/**
 * Apagar (soft delete). Grupo com filhas vivas → 409 `CATEGORY_HAS_CHILDREN`. Lançamentos, entidades
 * e regras da categoria vão para `reassignTo` (mesma natureza); sem `reassignTo`, lançamentos e
 * entidades ficam sem categoria (os não manuais são recalculados) e as regras são apagadas. Tudo
 * numa operação (undo).
 */
export const DeleteCategoryQuerySchema = z.object({
  reassignTo: IdSchema.optional(),
});
export type DeleteCategoryQuery = z.input<typeof DeleteCategoryQuerySchema>;

export const CategoryMutationResultSchema = z.object({
  category: CategorySchema,
  operationId: IdSchema,
});
export type CategoryMutationResult = z.infer<typeof CategoryMutationResultSchema>;

export const DeleteCategoryResultSchema = CategoryMutationResultSchema.extend({
  /** Lançamentos que mudaram de categoria (para `reassignTo` ou sem categoria). */
  transactionsAffected: z.int().nonnegative(),
  /** Entidades que tinham esta categoria como padrão. */
  merchantsAffected: z.int().nonnegative(),
  /** Regras apagadas (sem `reassignTo`). */
  rulesDeleted: z.int().nonnegative(),
  /** Regras movidas para `reassignTo`. */
  rulesMoved: z.int().nonnegative(),
});
export type DeleteCategoryResult = z.infer<typeof DeleteCategoryResultSchema>;

export const categoriesList = defineEndpoint({
  id: 'categories.list',
  method: 'GET',
  path: '/api/categories',
  query: ListCategoriesQuerySchema,
  response: CategoryListSchema,
  auth: 'authenticated',
  summary: 'Categorias (2 níveis), inclusive as de sistema, em ordem de exibição.',
});

export const categoriesCreate = defineEndpoint({
  id: 'categories.create',
  method: 'POST',
  path: '/api/categories',
  body: CreateCategoryBodySchema,
  response: CategoryMutationResultSchema,
  auth: 'authenticated',
  summary: 'Cria uma categoria (grupo ou filha de um grupo).',
});

export const categoriesUpdate = defineEndpoint({
  id: 'categories.update',
  method: 'PATCH',
  path: '/api/categories/:id',
  params: CategoryIdParamsSchema,
  body: UpdateCategoryBodySchema,
  response: CategoryMutationResultSchema,
  auth: 'authenticated',
  summary: 'Renomeia, move, recolore ou marca como essencial uma categoria (não de sistema).',
});

export const categoriesDelete = defineEndpoint({
  id: 'categories.delete',
  method: 'DELETE',
  path: '/api/categories/:id',
  params: CategoryIdParamsSchema,
  query: DeleteCategoryQuerySchema,
  response: DeleteCategoryResultSchema,
  auth: 'authenticated',
  summary:
    'Apaga uma categoria; lançamentos e entidades vão para reassignTo ou ficam sem categoria.',
});
