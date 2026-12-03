import {
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type Category,
  type CategoryRef,
  endpoints,
  type Merchant,
  type MerchantKind,
  type MerchantPage,
  type Transaction,
  type TransactionPage,
} from '@yufin/contracts';
import { api } from './api.ts';
import { useToast } from './components/toast.tsx';
import { plural } from './format.ts';
import { categoriesQuery, ledgerKeys } from './queries.ts';
import { syncErrorToast, syncResultMessage } from './sync-messages.tsx';

// Mutações do Marco B com atualização otimista (lancamentos.md, "Trocar categoria"): a tela muda
// na hora, o toast traz "Desfazer" com o `operationId`, e no fim tudo do livro-razão recarrega
// (relatórios, entidades, listas). Erro → volta o que estava e o toast oferece "Tentar de novo".

type Snapshot = [QueryKey, unknown][];

function restore(queryClient: QueryClient, snapshot: Snapshot | undefined) {
  for (const [key, data] of snapshot ?? []) queryClient.setQueryData(key, data);
}

function mapTransactionPages(
  queryClient: QueryClient,
  update: (tx: Transaction) => Transaction,
): Snapshot {
  const snapshot = queryClient.getQueriesData({ queryKey: ledgerKeys.transactionsAll });
  queryClient.setQueriesData<InfiniteData<TransactionPage>>(
    { queryKey: ledgerKeys.transactionsAll },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({ ...page, items: page.items.map(update) })),
      },
  );
  return snapshot;
}

/** Ref compacta a partir da categoria completa (o nome do grupo vem da lista). */
export function toCategoryRef(category: Category, all: Category[]): CategoryRef {
  const parent = category.parentId ? all.find((c) => c.id === category.parentId) : undefined;
  return {
    id: category.id,
    name: category.name,
    parentId: category.parentId,
    parentName: parent?.name ?? null,
    kind: category.kind,
    systemKey: category.systemKey,
    color: category.color,
    icon: category.icon,
  };
}

/**
 * Depois da troca, com `?cat=sem` a linha some da lista: o foco vai para o próximo chip (ou para o
 * h1, se a lista esvaziou).
 */
function nextChipAfter(anchor: HTMLElement | undefined): HTMLElement | null {
  if (!anchor) return null;
  const chips = [...document.querySelectorAll<HTMLElement>('[data-category-chip]')];
  const index = chips.indexOf(anchor);
  return index >= 0 ? (chips[index + 1] ?? chips[index - 1] ?? null) : null;
}

function restoreFocus(anchor: HTMLElement | undefined, next: HTMLElement | null) {
  if (!anchor || anchor.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body) return;
  if (next?.isConnected) next.focus();
  else document.querySelector<HTMLElement>('#conteudo h1')?.focus();
}

export interface CategorizeVars {
  tx: Transaction;
  category: Category | null;
  remember: boolean;
  anchor?: HTMLElement;
}

export function useCategorizeTransaction() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const mutation = useMutation({
    mutationFn: (vars: CategorizeVars) =>
      api.call(endpoints.transactionsCategorize, {
        body: {
          items: [{ transactionIds: [vars.tx.id], categoryId: vars.category?.id ?? null }],
          remember: vars.remember,
        },
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ledgerKeys.transactionsAll });
      const all = queryClient.getQueryData(categoriesQuery.queryKey) ?? [];
      const ref = vars.category ? toCategoryRef(vars.category, all) : null;
      const merchantId = vars.tx.merchant?.id;
      const snapshot = mapTransactionPages(queryClient, (tx) => {
        const same = tx.id === vars.tx.id;
        // "Lembrar": os não manuais da mesma entidade acompanham (a API confirma no refetch).
        const follows =
          vars.remember &&
          merchantId !== undefined &&
          tx.merchant?.id === merchantId &&
          tx.kind === 'regular' &&
          tx.categorySource !== 'manual';
        if (!same && !follows) return tx;
        return {
          ...tx,
          category: ref,
          categorySource: ref ? (same && !vars.remember ? 'manual' : 'merchant') : null,
        };
      });
      return { snapshot, next: nextChipAfter(vars.anchor) };
    },
    onError: (_error, vars, context) => {
      restore(queryClient, context?.snapshot);
      toast.show({
        message: 'Não deu para trocar a categoria. Tente de novo.',
        variant: 'error',
        action: { label: 'Tentar de novo', onClick: () => mutation.mutate(vars) },
      });
    },
    onSuccess: (result, vars) => {
      const name = vars.category?.name;
      const total = result.changed + result.propagated;
      const merchant = vars.tx.merchant?.displayName;
      let message: string;
      if (!name) message = 'Categoria removida.';
      else if (vars.remember && result.propagated > 0) {
        message = `${name} aplicada a ${plural(total, 'lançamento', 'lançamentos')}${merchant ? ` de ${merchant}` : ''}${result.rulesUpserted > 0 ? '; regra criada' : ''}.`;
      } else message = `Categoria trocada para ${name}.`;
      toast.show({ message, operationId: result.operationId });
    },
    onSettled: async (_result, _error, vars, context) => {
      await queryClient.invalidateQueries({ queryKey: ledgerKeys.all });
      restoreFocus(vars.anchor, context?.next ?? null);
    },
  });
  return mutation;
}

// ---------------------------------------------------------------------------------------------
// Entidade (apelido, categoria padrão, tipo)

export interface MerchantPatch {
  displayName?: string;
  category?: Category | null;
  kind?: MerchantKind;
}

export interface UpdateMerchantVars {
  merchant: Pick<Merchant, 'id' | 'displayName'>;
  patch: MerchantPatch;
  /** Chip usado (com `?sem`, a linha some e o foco vai para o próximo chip). */
  anchor?: HTMLElement;
}

export const MERCHANT_KIND_LABEL: Record<MerchantKind, string> = {
  business: 'Empresa',
  person: 'Pessoa',
  government: 'Governo',
  unknown: 'Não sei',
};

export function useUpdateMerchant() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const mutation = useMutation({
    mutationFn: ({ merchant, patch }: UpdateMerchantVars) =>
      api.call(endpoints.merchantsUpdate, {
        params: { id: merchant.id },
        body: {
          ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
          ...(patch.category !== undefined ? { categoryId: patch.category?.id ?? null } : {}),
          ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
        },
      }),
    onMutate: async ({ merchant, patch, anchor }) => {
      await queryClient.cancelQueries({ queryKey: ledgerKeys.merchantsAll });
      await queryClient.cancelQueries({ queryKey: ledgerKeys.transactionsAll });
      const all = queryClient.getQueryData(categoriesQuery.queryKey) ?? [];
      const ref =
        patch.category === undefined
          ? undefined
          : patch.category
            ? toCategoryRef(patch.category, all)
            : null;

      const apply = (m: Merchant): Merchant =>
        m.id !== merchant.id
          ? m
          : {
              ...m,
              ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
              ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
              ...(ref !== undefined ? { category: ref } : {}),
            };

      const merchantsSnapshot = queryClient.getQueriesData({ queryKey: ledgerKeys.merchantsAll });
      queryClient.setQueriesData<InfiniteData<MerchantPage> | Merchant>(
        { queryKey: ledgerKeys.merchantsAll },
        (data) => {
          if (!data) return data;
          if ('pages' in data) {
            return {
              ...data,
              pages: data.pages.map((page) => ({ ...page, items: page.items.map(apply) })),
            };
          }
          return apply(data);
        },
      );
      const txSnapshot = mapTransactionPages(queryClient, (tx) => {
        if (tx.merchant?.id !== merchant.id) return tx;
        const next = { ...tx };
        if (patch.displayName !== undefined || patch.kind !== undefined) {
          next.merchant = {
            ...tx.merchant,
            ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
            ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
          };
        }
        if (ref !== undefined && tx.kind === 'regular' && tx.categorySource !== 'manual') {
          next.category = ref;
          next.categorySource = ref ? 'merchant' : null;
        }
        return next;
      });
      return { snapshot: [...merchantsSnapshot, ...txSnapshot], next: nextChipAfter(anchor) };
    },
    onError: (_error, vars, context) => {
      restore(queryClient, context?.snapshot);
      toast.show({
        message: `Não deu para alterar ${vars.merchant.displayName}. Tente de novo.`,
        variant: 'error',
        action: { label: 'Tentar de novo', onClick: () => mutation.mutate(vars) },
      });
    },
    onSuccess: (result, { merchant, patch }) => {
      let message: string;
      if (patch.displayName !== undefined) {
        message = `Apelido trocado para ${result.merchant.displayName}.`;
      } else if (patch.category !== undefined) {
        const what = patch.category
          ? `${result.merchant.displayName} agora é ${patch.category.name}`
          : `${result.merchant.displayName} ficou sem categoria`;
        message =
          result.recategorized > 0
            ? `${what}; ${plural(result.recategorized, 'lançamento reclassificado', 'lançamentos reclassificados')}.`
            : `${what}.`;
      } else if (patch.kind !== undefined) {
        message = `${merchant.displayName}: tipo ${MERCHANT_KIND_LABEL[patch.kind].toLowerCase()}.`;
      } else message = 'Entidade alterada.';
      toast.show({ message, operationId: result.operationId });
    },
    onSettled: async (_result, _error, vars, context) => {
      await queryClient.invalidateQueries({ queryKey: ledgerKeys.all });
      restoreFocus(vars.anchor, context?.next ?? null);
    },
  });
  return mutation;
}

// ---------------------------------------------------------------------------------------------
// Etapa 05: "Atualizar agora" (sincronização com o MeuPluggy)

/**
 * Dispara `sync.run` e mostra o resultado no toast. Sem "Desfazer" aqui: desfazer uma
 * sincronização fica com o Claude (a execução seguinte traria de volta o que foi desfeito, ADR 0017).
 * No fim só a situação da sincronização recarrega; quem recarrega o resto do livro-razão é
 * `useSyncStatus` ao ver o `finishedAt` novo (vale também para as execuções agendadas).
 */
export function useSyncNow() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const mutation = useMutation({
    mutationKey: ['sync', 'run'],
    mutationFn: () => api.call(endpoints.syncRun, { body: {} }),
    onSuccess: (result) => {
      toast.show({ message: syncResultMessage(result.counts) });
    },
    onError: (error) => {
      const { message, isError, canRetry } = syncErrorToast(error);
      toast.show({
        message,
        ...(isError ? { variant: 'error' as const } : {}),
        ...(canRetry
          ? { action: { label: 'Tentar de novo', onClick: () => mutation.mutate() } }
          : {}),
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ledgerKeys.syncStatus }),
  });
  return mutation;
}
