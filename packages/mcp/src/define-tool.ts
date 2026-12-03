import type { CallToolResult, McpServer, ToolAnnotations } from '@modelcontextprotocol/server';
import {
  type ApiClient,
  ApiError,
  CategoryErrorCode,
  ContractError,
  LedgerErrorCode,
  PlanErrorCode,
  SyncErrorCode,
} from '@yufin/contracts';
import { z } from 'zod';
import { sanitizeUntrustedText } from './untrusted-text.ts';

/** O que uma tool precisa para ser registrada: o servidor da requisição e o client da API. */
export interface ToolContext {
  server: McpServer;
  api: ApiClient;
  /** Chamado com erros inesperados (não `ApiError`/`ContractError`) antes de virarem `INTERNAL`. */
  onUnexpectedError?: (error: unknown, toolName: string) => void;
}

export interface ToolConfig<I extends z.ZodObject, O extends z.ZodObject> {
  title: string;
  /** Em português: quando usar e o que devolve. Nunca interpole dados vindos da API aqui. */
  description: string;
  inputSchema: I;
  outputSchema: O;
  annotations: ToolAnnotations;
}

/** Corpo de `structuredContent` quando `isError: true`. */
export interface ToolErrorBody {
  error: {
    code: string;
    message: string;
    /** Como corrigir a chamada (texto fixo nosso, nunca dado de terceiros). */
    hint?: string;
    /** Só em `CONTRACT_REQUEST`: onde a entrada não bateu com o contrato. */
    issues?: { path: string; message: string }[];
  };
}

/** Schema de `ToolErrorBody['error']`, para tools que devolvem erros parciais (ex.: por arquivo). */
export const ToolErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  hint: z.string().optional(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

/**
 * Erro de uso detectado na própria tool (antes de chamar a API), ex.: `expectedCount` divergente.
 * `message` e `hint` são textos nossos; nunca interpole dado de terceiros (só IDs e números).
 */
export class ToolInputError extends Error {
  override readonly name = 'ToolInputError';
  readonly code: string;
  readonly hint: string | undefined;

  constructor(code: string, message: string, hint?: string) {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

const MAX_ERROR_MESSAGE_CHARS = 300;
const MAX_ISSUES = 10;

/**
 * Registra uma tool que sempre devolve `structuredContent` (validado pelo SDK contra
 * `outputSchema`) e `content[0].text` com o JSON do mesmo objeto. `ApiError` e `ContractError`
 * viram `isError` com `{ error: { code, message, hint? } }`; qualquer outro erro vira `INTERNAL`
 * sem expor a mensagem original.
 */
export function defineTool<I extends z.ZodObject, O extends z.ZodObject>(
  ctx: ToolContext,
  name: string,
  config: ToolConfig<I, O>,
  run: (args: z.output<I>, api: ApiClient) => Promise<z.output<O>>,
): void {
  const { server, api, onUnexpectedError } = ctx;
  // Os genéricos do SDK (StandardSchemaWithJSON) não se resolvem com I/O ainda abertos; o
  // contrato real está na assinatura de `defineTool`.
  const register = server.registerTool.bind(server) as (
    name: string,
    config: ToolConfig<z.ZodObject, z.ZodObject>,
    cb: (args: unknown) => Promise<CallToolResult>,
  ) => unknown;

  register(name, config, async (args) => {
    try {
      const output = await run(args as z.output<I>, api);
      return toolResult(output as Record<string, unknown>);
    } catch (error) {
      if (isUnexpectedError(error)) onUnexpectedError?.(error, name);
      return toolResult(toolErrorBody(error, name), true);
    }
  });
}

function toolResult(body: Record<string, unknown>, isError = false): CallToolResult {
  return {
    structuredContent: body,
    content: [{ type: 'text', text: JSON.stringify(body) }],
    ...(isError ? { isError: true } : {}),
  };
}

/** Erro que não é da API, do contrato nem de uso da tool (vira `INTERNAL`). */
export function isUnexpectedError(error: unknown): boolean {
  return !(
    error instanceof ApiError ||
    error instanceof ContractError ||
    error instanceof ToolInputError
  );
}

/**
 * Converte um erro em `{ error: { code, message, hint?, issues? } }` com mensagem saneada. Usado
 * por `defineTool` e por tools que agregam erros parciais sem abortar (ex.: `import_statements`).
 */
export function toolErrorBody(
  error: unknown,
  toolName: string,
): Record<string, unknown> & ToolErrorBody {
  if (error instanceof ToolInputError) {
    return {
      error: {
        code: error.code,
        message: safeMessage(error.message),
        ...(error.hint ? { hint: error.hint } : {}),
      },
    };
  }
  if (error instanceof ApiError) {
    const hint = hintForErrorCode(error.code) ?? hintForStatus(error.status);
    return {
      error: {
        code: error.code,
        message: safeMessage(error.message),
        ...(hint ? { hint } : {}),
      },
    };
  }
  if (error instanceof ContractError) {
    if (error.phase === 'request') {
      return {
        error: {
          code: 'CONTRACT_REQUEST',
          message: `Parâmetros inválidos para ${error.endpointId}.`,
          hint: 'Corrija os campos listados em issues e chame a tool de novo.',
          issues: error.issues.slice(0, MAX_ISSUES).map((issue) => ({
            path: issue.path.map(String).join('.'),
            message: safeMessage(issue.message),
          })),
        },
      };
    }
    return {
      error: {
        code: 'CONTRACT_RESPONSE',
        message: `A resposta de ${error.endpointId} não bate com o contrato.`,
        hint: 'Bug ou versões divergentes entre MCP e API. Não repita a chamada; avise o Yuri.',
      },
    };
  }
  return {
    error: {
      code: 'INTERNAL',
      message: `Falha inesperada ao executar ${toolName}.`,
      hint: 'Tente de novo uma vez; se persistir, veja os logs do servidor.',
    },
  };
}

/** Dicas por código estável da API (texto fixo nosso). Têm precedência sobre a dica por status. */
const HINT_BY_CODE: Record<string, string> = {
  [LedgerErrorCode.UNDO_CONFLICT]:
    'Operações posteriores tocaram as mesmas linhas. Rode undo_operation com dryRun:true para ' +
    'ver blockingOperations e desfaça-as antes (da mais recente para a mais antiga).',
  [LedgerErrorCode.ALREADY_UNDONE]: 'Essa operação já foi desfeita; nada a fazer.',
  [LedgerErrorCode.NOT_UNDOABLE]:
    'Essa operação não pode ser desfeita (é um undo, não alterou nada ou está fora da auditoria).',
  [LedgerErrorCode.IMPORT_FORMAT_UNKNOWN]:
    'Mande o texto integral de um .csv ou .ofx exportado pelo Nubank (PDF não é aceito), sem ' +
    'editar nem resumir o conteúdo.',
  [LedgerErrorCode.IMPORT_INVALID]:
    'Arquivo reconhecido mas inválido (ex.: linhas demais ou linha malformada). Confira se o ' +
    'conteúdo foi enviado inteiro e sem alterações.',
  [LedgerErrorCode.IMPORT_DUE_DATE_REQUIRED]:
    'Fatura do cartão sem vencimento: use o nome original Nubank_AAAA-MM-DD.csv ou informe ' +
    'dueDate (YYYY-MM-DD).',
  [LedgerErrorCode.IMPORT_ACCOUNT_MISMATCH]:
    'accountId é de outro tipo de conta: omita accountId ou use um id de list_accounts do tipo certo.',
  [LedgerErrorCode.TRANSFER_INVALID]:
    'As pernas precisam ser de contas diferentes, com sinais opostos e não apagadas; confira os ' +
    'ids com list_transactions.',
  [LedgerErrorCode.TRANSFER_LINKED]:
    'Um dos lançamentos já está pareado: rode unlink_transfer com o transferId dele antes.',
  [CategoryErrorCode.CATEGORY_SYSTEM]:
    'Categoria de sistema não pode ser alterada nem apagada; crie uma categoria comum.',
  [CategoryErrorCode.CATEGORY_DUPLICATE]:
    'Já existe categoria com esse nome no mesmo nível: use a existente (list_categories) ou ' +
    'outro nome.',
  [CategoryErrorCode.CATEGORY_HAS_CHILDREN]:
    'O grupo tem filhas: apague-as ou mova-as (update_category com parentId) antes.',
  [CategoryErrorCode.CATEGORY_INVALID]:
    'Categoria incompatível: use uma com assignable:true em list_categories (transfer/debt ' +
    'nunca), sem 3º nível nem filha de grupo de sistema; reassignTo precisa ter a mesma natureza.',
  [CategoryErrorCode.CATEGORIZE_INVALID]:
    'Só lançamentos regular e não apagados podem ser categorizados; tire da lista os ids ' +
    'citados (confira kind em list_transactions).',
  [CategoryErrorCode.MERCHANT_MERGE_INVALID]:
    'Alguma entidade não existe ou já foi apagada/fundida; releia os ids com list_merchants.',
  [CategoryErrorCode.EXPECTED_COUNT_MISMATCH]:
    'O estado mudou desde a prévia: rode de novo com dryRun:true e use o número novo como ' +
    'expectedCount. Nada foi gravado.',
  [CategoryErrorCode.BULK_LIMIT_EXCEEDED]:
    'Acima do teto por chamada: divida em lotes menores (ou fatie por período com from/to).',
  [PlanErrorCode.BUDGET_TARGET_INVALID]:
    'Meta só para categoria de gasto viva (assignable, kind expense/fee em list_categories; ' +
    'nunca receita, transferência ou movimento de dívida) ou entidade viva (list_merchants).',
  [PlanErrorCode.SAVINGS_ACCOUNT_REQUIRED]:
    'Não há conta savings (ou o accountId não é savings): confira em list_accounts o id da ' +
    'conta de kind savings (Caixinha).',
  [PlanErrorCode.SAVINGS_ACCOUNT_AMBIGUOUS]:
    'Há mais de uma conta savings: informe accountId (list_accounts, kind savings).',
  [PlanErrorCode.BALANCE_ACCOUNT_INVALID]:
    'Saldo manual só em conta corrente ou savings não apagada; cartão não aceita. Confira o id ' +
    'em list_accounts.',
  [SyncErrorCode.SYNC_DISABLED]:
    'A sincronização com o MeuPluggy está desligada no servidor: falta o Yuri rodar ' +
    '`pnpm prod:setup pluggy` uma vez. Até lá, atualize com arquivos (import_statements).',
  [SyncErrorCode.SYNC_RUNNING]:
    'Já há uma sincronização em andamento: espere ~1 minuto, confira get_sync_status e só ' +
    'então repita.',
  [SyncErrorCode.PLUGGY_AUTH_FAILED]:
    'O Pluggy recusou as credenciais do servidor: o Yuri precisa refazer `pnpm pluggy:setup` e ' +
    '`pnpm prod:setup pluggy`. Nada foi gravado; até lá, use arquivos (import_statements).',
  [SyncErrorCode.PLUGGY_CONSENT_REQUIRED]:
    'A conexão com o Nubank expirou ou pede ação: diga ao Yuri para renovar a autorização em ' +
    'meu.pluggy.ai e depois rode sync_now de novo. Nada foi gravado; arquivos funcionam até lá.',
  [SyncErrorCode.PLUGGY_UNAVAILABLE]:
    'O Pluggy está fora do ar ou lento; nada foi gravado. Tente de novo em alguns minutos ou ' +
    'use arquivos (import_statements).',
  [SyncErrorCode.PLUGGY_BAD_RESPONSE]:
    'Resposta inesperada do Pluggy; nada foi gravado. Não repita em sequência: avise o Yuri e ' +
    'use arquivos (import_statements).',
  [SyncErrorCode.SYNC_FAILED]:
    'Falha interna ao gravar a sincronização; nada foi gravado. Tente uma vez; se persistir, ' +
    'use arquivos (import_statements) e avise o Yuri.',
};

/** Dica fixa para um código estável da API (ou `undefined` se não houver). */
export function hintForErrorCode(code: string): string | undefined {
  return Object.hasOwn(HINT_BY_CODE, code) ? HINT_BY_CODE[code] : undefined;
}

function hintForStatus(status: number): string | undefined {
  if (status === 400 || status === 422) return 'Corrija os parâmetros da chamada e tente de novo.';
  if (status === 401 || status === 403) return 'Credencial recusada; confira o YUFIN_TOKEN.';
  if (status === 404) return 'Recurso não encontrado; confira o id informado.';
  if (status === 409) return 'Conflito com o estado atual; releia o recurso antes de repetir.';
  if (status >= 500) return 'Falha no servidor; tente de novo uma vez.';
  return undefined;
}

function safeMessage(message: string): string {
  return sanitizeUntrustedText(message, MAX_ERROR_MESSAGE_CHARS);
}
