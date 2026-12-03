import { z } from 'zod';

/** Formato único de erro da API: `{ error: { code, message, details? } }`. */
export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

/**
 * Códigos de erro da autenticação web (sem `enum` TS: erasableSyntaxOnly).
 * - `INVALID_CREDENTIALS` (401): senha errada.
 * - `TOO_MANY_ATTEMPTS` (429): header `Retry-After` + `details` em `TooManyAttemptsDetailsSchema`.
 * - `AUTH_NOT_CONFIGURED` (503): servidor sem senha configurada (`WEB_PASSWORD_HASH`).
 * - `ORIGIN_REJECTED` (403): `Origin` ausente ou diferente da origem pública (CSRF).
 * - `UNAUTHENTICATED` (401): rota protegida sem sessão válida.
 */
export const AuthErrorCode = {
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOO_MANY_ATTEMPTS: 'TOO_MANY_ATTEMPTS',
  AUTH_NOT_CONFIGURED: 'AUTH_NOT_CONFIGURED',
  ORIGIN_REJECTED: 'ORIGIN_REJECTED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
} as const;
export type AuthErrorCode = (typeof AuthErrorCode)[keyof typeof AuthErrorCode];

/** `details` do 429 `TOO_MANY_ATTEMPTS`: segundos até poder tentar de novo (igual ao `Retry-After`). */
export const TooManyAttemptsDetailsSchema = z.object({
  retryAfterSeconds: z.int().nonnegative(),
});
export type TooManyAttemptsDetails = z.infer<typeof TooManyAttemptsDetailsSchema>;

/** Código usado quando a resposta de erro não segue `ApiErrorBody`. */
export const UNKNOWN_ERROR_CODE = 'UNKNOWN';

/** Erro devolvido pela API (status 4xx/5xx). `code` é estável e repassado pelo MCP ao Claude. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }

  /** Corpo no formato `ApiErrorBody` (útil para repassar o erro adiante). */
  toBody(): ApiErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details === undefined ? {} : { details: this.details }),
      },
    };
  }
}

/**
 * Violação de contrato detectada no client: a entrada não bate com os schemas do endpoint
 * (`phase: 'request'`) ou a resposta de sucesso não bate com `response` (`phase: 'response'`).
 * Na fase `response` indica bug ou versões divergentes entre client e servidor.
 */
export class ContractError extends Error {
  override readonly name = 'ContractError';
  readonly endpointId: string;
  readonly phase: 'request' | 'response';
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(
    endpointId: string,
    phase: 'request' | 'response',
    message: string,
    issues: readonly z.core.$ZodIssue[] = [],
  ) {
    super(message);
    this.endpointId = endpointId;
    this.phase = phase;
    this.issues = issues;
  }
}

/**
 * Códigos de erro do livro-razão (Etapa 03). Estáveis: o MCP repassa ao Claude.
 * - `UNDO_CONFLICT` (409): operação posterior, não desfeita (e que não é undo), tocou as mesmas
 *   linhas; `details.blockingOperations` (desfaça-as antes, da mais recente para a mais antiga).
 * - `ALREADY_UNDONE` (409): a operação já foi desfeita.
 * - `NOT_UNDOABLE` (409): é um undo (undo de undo não existe), não alterou nada, ou toca tabela
 *   fora de `UNDOABLE_TABLES`. ADR 0014.
 * - `IMPORT_FORMAT_UNKNOWN` (422): o conteúdo não é um extrato Nubank reconhecido.
 * - `IMPORT_INVALID` (422): arquivo reconhecido mas inválido (ex.: excede o teto de linhas);
 *   `details` traz linha e motivo.
 * - `IMPORT_DUE_DATE_REQUIRED` (422): CSV do cartão sem vencimento no nome e sem `dueDate`.
 * - `IMPORT_ACCOUNT_MISMATCH` (422): `accountId` de tipo incompatível com o formato.
 * - `IMPORT_ACCOUNT_AMBIGUOUS` (422): há mais de uma conta do tipo; informe `accountId`.
 * - `TRANSFER_INVALID` (422): pernas na mesma conta, com mesmo sinal ou apagadas.
 * - `TRANSFER_LINKED` (409): lançamento já pareado (desfaça o par antes).
 * - `CONFLICT` (409): conflito genérico de estado (ex.: concorrência).
 */
export const LedgerErrorCode = {
  UNDO_CONFLICT: 'UNDO_CONFLICT',
  ALREADY_UNDONE: 'ALREADY_UNDONE',
  NOT_UNDOABLE: 'NOT_UNDOABLE',
  IMPORT_FORMAT_UNKNOWN: 'IMPORT_FORMAT_UNKNOWN',
  IMPORT_INVALID: 'IMPORT_INVALID',
  IMPORT_DUE_DATE_REQUIRED: 'IMPORT_DUE_DATE_REQUIRED',
  IMPORT_ACCOUNT_MISMATCH: 'IMPORT_ACCOUNT_MISMATCH',
  IMPORT_ACCOUNT_AMBIGUOUS: 'IMPORT_ACCOUNT_AMBIGUOUS',
  TRANSFER_INVALID: 'TRANSFER_INVALID',
  TRANSFER_LINKED: 'TRANSFER_LINKED',
  CONFLICT: 'CONFLICT',
} as const;
export type LedgerErrorCode = (typeof LedgerErrorCode)[keyof typeof LedgerErrorCode];

/**
 * Códigos de erro de categorias, entidades e operações em massa (Etapa 03, Marco B).
 * - `CATEGORY_SYSTEM` (409): categoria de sistema é imutável.
 * - `CATEGORY_DUPLICATE` (409): já existe categoria viva com esse nome no mesmo nível.
 * - `CATEGORY_HAS_CHILDREN` (409): grupo com filhas vivas não pode ser apagado.
 * - `CATEGORY_INVALID` (422): 3º nível, grupo de sistema, natureza incompatível, categoria
 *   `transfer`/`debt` atribuída ou `reassignTo` inválido; `details.reason`.
 * - `CATEGORIZE_INVALID` (422): lançamento não `regular` ou apagado; `details.transactionIds`.
 * - `MERCHANT_MERGE_INVALID` (422): entidade apagada ou inexistente no merge; `details.ids`.
 * - `EXPECTED_COUNT_MISMATCH` (409): a operação em massa casaria outra quantidade;
 *   `details.expected`/`actual`. Nada gravado.
 * - `BULK_LIMIT_EXCEEDED` (422): acima do teto por chamada; `details.max`/`actual`.
 */
export const CategoryErrorCode = {
  CATEGORY_SYSTEM: 'CATEGORY_SYSTEM',
  CATEGORY_DUPLICATE: 'CATEGORY_DUPLICATE',
  CATEGORY_HAS_CHILDREN: 'CATEGORY_HAS_CHILDREN',
  CATEGORY_INVALID: 'CATEGORY_INVALID',
  CATEGORIZE_INVALID: 'CATEGORIZE_INVALID',
  MERCHANT_MERGE_INVALID: 'MERCHANT_MERGE_INVALID',
  EXPECTED_COUNT_MISMATCH: 'EXPECTED_COUNT_MISMATCH',
  BULK_LIMIT_EXCEEDED: 'BULK_LIMIT_EXCEEDED',
} as const;
export type CategoryErrorCode = (typeof CategoryErrorCode)[keyof typeof CategoryErrorCode];

/**
 * Códigos de erro de plano, metas e Caixinha (Etapa 04).
 * - `BUDGET_TARGET_INVALID` (422): categoria que não é de gasto (receita, transferência, movimento
 *   de dívida) ou apagada; entidade apagada/fundida. `details.reason`.
 * - `SAVINGS_ACCOUNT_REQUIRED` (422): não há conta `savings` (ou `accountId` não é `savings`).
 * - `SAVINGS_ACCOUNT_AMBIGUOUS` (422): há mais de uma conta `savings`; informe `accountId`.
 * - `BALANCE_ACCOUNT_INVALID` (422): saldo manual em cartão (ou conta apagada).
 */
export const PlanErrorCode = {
  BUDGET_TARGET_INVALID: 'BUDGET_TARGET_INVALID',
  SAVINGS_ACCOUNT_REQUIRED: 'SAVINGS_ACCOUNT_REQUIRED',
  SAVINGS_ACCOUNT_AMBIGUOUS: 'SAVINGS_ACCOUNT_AMBIGUOUS',
  BALANCE_ACCOUNT_INVALID: 'BALANCE_ACCOUNT_INVALID',
} as const;
export type PlanErrorCode = (typeof PlanErrorCode)[keyof typeof PlanErrorCode];

/**
 * Códigos de erro da sincronização com o MeuPluggy (Etapa 05). Também aparecem em
 * `sync.status` → `lastRun.errorCode`. Nunca trazem texto cru do Pluggy nem a chave.
 * - `SYNC_DISABLED` (503): servidor sem `PLUGGY_CLIENT_ID`/`PLUGGY_CLIENT_SECRET`/`PLUGGY_ITEM_ID`.
 * - `SYNC_RUNNING` (409): já há uma sincronização em andamento; tente de novo em instantes.
 * - `PLUGGY_AUTH_FAILED` (502): o Pluggy recusou as credenciais do servidor (refazer o setup).
 * - `PLUGGY_CONSENT_REQUIRED` (502): a conexão com o Nubank expirou ou pede ação; o Yuri renova a
 *   autorização em meu.pluggy.ai.
 * - `PLUGGY_UNAVAILABLE` (502): Pluggy fora do ar, lento (timeout) ou limitando (429) após as
 *   novas tentativas.
 * - `PLUGGY_BAD_RESPONSE` (502): resposta inesperada do Pluggy (formato ou status).
 * - `SYNC_ACCOUNT_AMBIGUOUS` (409): há mais de uma conta corrente viva no YuFin e nenhuma está
 *   ligada ao Pluggy; `details.accountIds`.
 * - `SYNC_FAILED` (500): erro interno ao gravar; nada foi gravado.
 */
export const SyncErrorCode = {
  SYNC_DISABLED: 'SYNC_DISABLED',
  SYNC_RUNNING: 'SYNC_RUNNING',
  PLUGGY_AUTH_FAILED: 'PLUGGY_AUTH_FAILED',
  PLUGGY_CONSENT_REQUIRED: 'PLUGGY_CONSENT_REQUIRED',
  PLUGGY_UNAVAILABLE: 'PLUGGY_UNAVAILABLE',
  PLUGGY_BAD_RESPONSE: 'PLUGGY_BAD_RESPONSE',
  SYNC_ACCOUNT_AMBIGUOUS: 'SYNC_ACCOUNT_AMBIGUOUS',
  SYNC_FAILED: 'SYNC_FAILED',
} as const;
export type SyncErrorCode = (typeof SyncErrorCode)[keyof typeof SyncErrorCode];
