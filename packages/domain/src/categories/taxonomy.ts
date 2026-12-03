import type { SystemHint } from '../import/classify.ts';

/**
 * Taxonomia padrão de categorias (seed da migration 0006), 2 níveis, em pt-BR.
 *
 * - Todo nó tem `key` estável (`grupo` ou `grupo.filha`, só `[a-z0-9_.]`). Renomear o `name` é
 *   livre; a `key` nunca muda (o seed e as regras de sistema dependem dela).
 * - Categorias de sistema têm `systemKey` (= `key`): transferências, movimento de dívida,
 *   encargos, estornos e "a classificar". Não aparecem no seletor de categoria da web e não podem
 *   ser apagadas.
 * - Um lançamento recebe uma categoria **folha**: uma filha, ou um grupo sem filhas (`estornos`,
 *   `a_classificar`).
 * - `color` é a **chave** do token (design-system §2.4), nunca hex: grupos de despesa alternam
 *   `cat-1…cat-5`; receitas usam `cat-6` (verde, coerente com `income`); Outros e as de sistema
 *   (transferência, dívida, estornos, a classificar) usam `cat-neutral`; encargos usam `interest`
 *   (o magenta de juros). As filhas herdam a cor do grupo.
 * - `icon` é um nome do Lucide de uma lista fechada (`CATEGORY_ICONS`); a web cai em `Tag` se o
 *   nome for desconhecido.
 * - `isEssential` alimenta a auditoria "despesa essencial no crédito" (regras §6). A lista segue a
 *   P8 (aluguel, condomínio, contas de casa, mercado, farmácia, transporte) **[a confirmar]**.
 */

export const CATEGORY_KINDS = ['expense', 'income', 'transfer', 'debt', 'fee'] as const;
/** `expense`/`fee` entram em gastos; `income` em receitas; `transfer`/`debt` em nenhum dos dois. */
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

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
export type CategoryColor = (typeof CATEGORY_COLORS)[number];

/** Ícones permitidos (nomes do `lucide-react`, conferidos na 1.49.0). Lista fechada. */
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
export type CategoryIcon = (typeof CATEGORY_ICONS)[number];

export interface CategorySeed {
  /** Chave estável: `grupo` (1º nível) ou `grupo.filha` (2º nível). */
  readonly key: string;
  /** `key` do grupo; `null` no 1º nível. */
  readonly parentKey: string | null;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly isEssential: boolean;
  readonly color: CategoryColor;
  readonly icon: CategoryIcon;
  /** Só nas categorias de sistema (= `key`). */
  readonly systemKey: string | null;
  /** Ordem de exibição dentro do nível (0, 1, 2…). */
  readonly sortOrder: number;
}

interface ChildDef {
  readonly key: string;
  readonly name: string;
  readonly icon: CategoryIcon;
  readonly essential?: boolean;
}

interface GroupDef {
  readonly key: string;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly color: CategoryColor;
  readonly icon: CategoryIcon;
  readonly system?: boolean;
  readonly essential?: boolean;
  readonly children: readonly ChildDef[];
}

const GROUPS: readonly GroupDef[] = [
  {
    key: 'moradia',
    name: 'Moradia',
    kind: 'expense',
    color: 'cat-1',
    icon: 'House',
    children: [
      { key: 'aluguel', name: 'Aluguel', icon: 'KeyRound', essential: true },
      { key: 'condominio', name: 'Condomínio', icon: 'Building2', essential: true },
      { key: 'energia', name: 'Energia', icon: 'Zap', essential: true },
      { key: 'agua', name: 'Água e esgoto', icon: 'Droplet', essential: true },
      { key: 'gas', name: 'Gás', icon: 'Flame', essential: true },
      { key: 'internet', name: 'Internet e TV', icon: 'Wifi', essential: true },
      { key: 'manutencao', name: 'Manutenção da casa', icon: 'Wrench' },
    ],
  },
  {
    key: 'alimentacao',
    name: 'Alimentação',
    kind: 'expense',
    color: 'cat-2',
    icon: 'UtensilsCrossed',
    children: [
      { key: 'mercado', name: 'Mercado', icon: 'ShoppingCart', essential: true },
      {
        key: 'marmita',
        name: 'Marmita e refeição do dia a dia',
        icon: 'Soup',
        essential: true,
      },
      { key: 'restaurantes', name: 'Restaurantes e bares', icon: 'Utensils' },
      { key: 'delivery', name: 'Delivery', icon: 'Bike' },
      { key: 'padaria_lanches', name: 'Padaria e lanches', icon: 'Croissant' },
      { key: 'bebidas', name: 'Bebidas', icon: 'Beer' },
    ],
  },
  {
    key: 'transporte',
    name: 'Transporte',
    kind: 'expense',
    color: 'cat-3',
    icon: 'Car',
    children: [
      { key: 'aplicativo', name: 'Aplicativo (Uber, 99)', icon: 'CarTaxiFront' },
      { key: 'combustivel', name: 'Combustível', icon: 'Fuel', essential: true },
      { key: 'publico', name: 'Transporte público', icon: 'Bus', essential: true },
      { key: 'estacionamento', name: 'Estacionamento e pedágio', icon: 'SquareParking' },
      { key: 'veiculo', name: 'Manutenção e seguro do veículo', icon: 'CarFront' },
    ],
  },
  {
    key: 'saude',
    name: 'Saúde',
    kind: 'expense',
    color: 'cat-4',
    icon: 'HeartPulse',
    children: [
      { key: 'farmacia', name: 'Farmácia', icon: 'Pill', essential: true },
      { key: 'consultas', name: 'Consultas e exames', icon: 'Stethoscope', essential: true },
      { key: 'plano', name: 'Plano e convênio', icon: 'ShieldPlus', essential: true },
      { key: 'academia', name: 'Academia e esporte', icon: 'Dumbbell' },
    ],
  },
  {
    key: 'contas',
    name: 'Contas e assinaturas',
    kind: 'expense',
    color: 'cat-5',
    icon: 'Receipt',
    children: [
      { key: 'celular', name: 'Celular', icon: 'Smartphone', essential: true },
      { key: 'streaming', name: 'Streaming', icon: 'Tv' },
      { key: 'digitais', name: 'Apps e serviços digitais', icon: 'Cloud' },
      { key: 'seguros', name: 'Seguros', icon: 'Shield' },
    ],
  },
  {
    key: 'compras',
    name: 'Compras',
    kind: 'expense',
    color: 'cat-1',
    icon: 'ShoppingBag',
    children: [
      { key: 'roupas', name: 'Roupas e calçados', icon: 'Shirt' },
      { key: 'eletronicos', name: 'Eletrônicos', icon: 'Laptop' },
      { key: 'casa', name: 'Casa e utilidades', icon: 'Sofa' },
      { key: 'diversos', name: 'Compras online e diversos', icon: 'Package' },
    ],
  },
  {
    key: 'lazer',
    name: 'Lazer',
    kind: 'expense',
    color: 'cat-2',
    icon: 'PartyPopper',
    children: [
      { key: 'eventos', name: 'Eventos e shows', icon: 'Ticket' },
      { key: 'passeios', name: 'Cinema e passeios', icon: 'Clapperboard' },
      { key: 'viagens', name: 'Viagens', icon: 'Plane' },
      { key: 'hobbies', name: 'Jogos e hobbies', icon: 'Gamepad2' },
    ],
  },
  {
    key: 'educacao',
    name: 'Educação',
    kind: 'expense',
    color: 'cat-3',
    icon: 'GraduationCap',
    children: [
      { key: 'cursos', name: 'Cursos e mensalidades', icon: 'School' },
      { key: 'livros', name: 'Livros e material', icon: 'BookOpen' },
    ],
  },
  {
    key: 'cuidados',
    name: 'Cuidados pessoais',
    kind: 'expense',
    color: 'cat-4',
    icon: 'Sparkles',
    children: [{ key: 'beleza', name: 'Beleza e higiene', icon: 'Scissors' }],
  },
  {
    key: 'pessoas',
    name: 'Pessoas e família',
    kind: 'expense',
    color: 'cat-5',
    icon: 'Users',
    children: [
      { key: 'familia', name: 'Família', icon: 'HeartHandshake' },
      { key: 'presentes', name: 'Presentes e doações', icon: 'Gift' },
      { key: 'servicos', name: 'Serviços de autônomos', icon: 'Hammer' },
    ],
  },
  {
    key: 'pets',
    name: 'Pets',
    kind: 'expense',
    color: 'cat-1',
    icon: 'PawPrint',
    children: [{ key: 'cuidados', name: 'Ração e veterinário', icon: 'Bone' }],
  },
  {
    key: 'impostos',
    name: 'Impostos e taxas',
    kind: 'expense',
    color: 'cat-2',
    icon: 'Landmark',
    children: [
      { key: 'impostos', name: 'Impostos', icon: 'Landmark', essential: true },
      { key: 'taxas', name: 'Taxas e documentos', icon: 'FileText' },
    ],
  },
  {
    // P13: Pix para quitar dívida com outro banco é despesa "Dívidas" (não é transferência nem
    // `movimento_divida`, que é só o parcelamento da fatura do próprio cartão).
    key: 'dividas',
    name: 'Dívidas',
    kind: 'expense',
    color: 'cat-3',
    icon: 'HandCoins',
    children: [{ key: 'pagamento', name: 'Pagamento de dívida ou empréstimo', icon: 'Banknote' }],
  },
  {
    key: 'outros',
    name: 'Outros',
    kind: 'expense',
    color: 'cat-neutral',
    icon: 'CircleEllipsis',
    children: [
      { key: 'gastos', name: 'Outros gastos', icon: 'CircleEllipsis' },
      { key: 'saques', name: 'Saques', icon: 'Banknote' },
    ],
  },
  {
    key: 'receitas',
    name: 'Receitas',
    kind: 'income',
    color: 'cat-6',
    icon: 'Wallet',
    children: [
      // P12: a entrada mensal fixa é o salário.
      { key: 'salario', name: 'Salário', icon: 'Briefcase' },
      // P11: "Crédito em conta" pequeno (R$ 20–40/mês) é cashback.
      { key: 'cashback', name: 'Cashback', icon: 'Coins' },
      { key: 'reembolsos', name: 'Reembolsos e devoluções', icon: 'RotateCcw' },
      { key: 'rendimentos', name: 'Rendimentos', icon: 'PiggyBank' },
      { key: 'outras', name: 'Outras receitas', icon: 'CirclePlus' },
    ],
  },
  // --- sistema ---
  {
    key: 'transferencia',
    name: 'Transferências',
    kind: 'transfer',
    color: 'cat-neutral',
    icon: 'ArrowLeftRight',
    system: true,
    children: [
      { key: 'pagamento_fatura', name: 'Pagamento de fatura', icon: 'CreditCard' },
      { key: 'pix_credito', name: 'Pix no crédito', icon: 'QrCode' },
      { key: 'limite_convertido', name: 'Limite convertido em saldo', icon: 'ArrowLeftRight' },
      { key: 'reserva', name: 'Reserva (RDB e caixinhas)', icon: 'PiggyBank' },
      { key: 'entre_contas', name: 'Entre contas próprias', icon: 'ArrowLeftRight' },
    ],
  },
  {
    key: 'movimento_divida',
    name: 'Movimento de dívida',
    kind: 'debt',
    color: 'cat-neutral',
    icon: 'Layers',
    system: true,
    children: [
      { key: 'parcelamento_fatura', name: 'Parcelamento de fatura', icon: 'Layers' },
      { key: 'saldo_anterior', name: 'Saldo de fatura anterior', icon: 'Layers' },
    ],
  },
  {
    key: 'encargos',
    name: 'Juros e encargos',
    kind: 'fee',
    color: 'interest',
    icon: 'Percent',
    system: true,
    children: [
      { key: 'juros_rotativo', name: 'Juros do rotativo', icon: 'Percent' },
      { key: 'juros_parcelamento', name: 'Juros de parcelamento', icon: 'Percent' },
      { key: 'juros_pix_credito', name: 'Juros do Pix no crédito', icon: 'Percent' },
      { key: 'juros_mora', name: 'Juros de mora', icon: 'Percent' },
      { key: 'multa', name: 'Multa por atraso', icon: 'Percent' },
      { key: 'iof', name: 'IOF', icon: 'Percent' },
      { key: 'iof_internacional', name: 'IOF de compra internacional', icon: 'Percent' },
      { key: 'tarifa', name: 'Tarifas', icon: 'Percent' },
    ],
  },
  {
    // Estorno sem compra original encontrada (o normal é abater a categoria da compra).
    key: 'estornos',
    name: 'Estornos',
    kind: 'expense',
    color: 'cat-neutral',
    icon: 'RotateCcw',
    system: true,
    children: [],
  },
  {
    // Visto pelo Claude, esperando o Yuri (ex.: "Crédito em conta" de origem desconhecida). Nos
    // relatórios conta como "sem categoria".
    key: 'a_classificar',
    name: 'A classificar',
    kind: 'expense',
    color: 'cat-neutral',
    icon: 'CircleHelp',
    system: true,
    children: [],
  },
];

function flatten(groups: readonly GroupDef[]): CategorySeed[] {
  const out: CategorySeed[] = [];
  groups.forEach((g, gi) => {
    out.push({
      key: g.key,
      parentKey: null,
      name: g.name,
      kind: g.kind,
      isEssential: g.essential ?? false,
      color: g.color,
      icon: g.icon,
      systemKey: g.system ? g.key : null,
      sortOrder: gi,
    });
    g.children.forEach((c, ci) => {
      const key = `${g.key}.${c.key}`;
      out.push({
        key,
        parentKey: g.key,
        name: c.name,
        kind: g.kind,
        isEssential: c.essential ?? false,
        color: g.color,
        icon: c.icon,
        systemKey: g.system ? key : null,
        sortOrder: ci,
      });
    });
  });
  return out;
}

/** Seed completo (grupos antes das filhas de cada grupo). Ordem estável. */
export const CATEGORY_TAXONOMY: readonly CategorySeed[] = Object.freeze(flatten(GROUPS));

/** Chaves de sistema usadas pelo código (importação, relatórios). */
export const SYSTEM_CATEGORY_KEYS = {
  transfer: 'transferencia',
  invoicePayment: 'transferencia.pagamento_fatura',
  pixCredit: 'transferencia.pix_credito',
  creditLimitConversion: 'transferencia.limite_convertido',
  reserve: 'transferencia.reserva',
  ownAccounts: 'transferencia.entre_contas',
  debtMovement: 'movimento_divida',
  invoiceInstallment: 'movimento_divida.parcelamento_fatura',
  fees: 'encargos',
  iofInternational: 'encargos.iof_internacional',
  pixCreditInterest: 'encargos.juros_pix_credito',
  refunds: 'estornos',
  toReview: 'a_classificar',
} as const;

const HINT_TO_SYSTEM_KEY: Readonly<Record<SystemHint, string>> = {
  pagamento_fatura: SYSTEM_CATEGORY_KEYS.invoicePayment,
  pix_credito: SYSTEM_CATEGORY_KEYS.pixCredit,
  limite_convertido: SYSTEM_CATEGORY_KEYS.creditLimitConversion,
  reserva: SYSTEM_CATEGORY_KEYS.reserve,
  parcelamento_fatura: SYSTEM_CATEGORY_KEYS.invoiceInstallment,
  iof_internacional: SYSTEM_CATEGORY_KEYS.iofInternational,
  // Estorno: o normal é herdar a categoria da compra original (`linkRelatedLines`); esta é a
  // categoria quando não há original.
  estorno: SYSTEM_CATEGORY_KEYS.refunds,
};

/** Categoria de sistema para a dica da importação (`classifyNubankLine().systemHint`). */
export function systemCategoryKeyForHint(hint: SystemHint): string {
  return HINT_TO_SYSTEM_KEY[hint];
}

/** Nó da taxonomia pela chave (ou `undefined`). */
export function taxonomyNode(key: string): CategorySeed | undefined {
  return CATEGORY_TAXONOMY.find((c) => c.key === key);
}

/** Verdadeiro se a chave é de uma categoria que recebe lançamentos (filha, ou grupo sem filhas). */
export function isLeafCategoryKey(key: string): boolean {
  if (!CATEGORY_TAXONOMY.some((c) => c.key === key)) return false;
  return !CATEGORY_TAXONOMY.some((c) => c.parentKey === key);
}
