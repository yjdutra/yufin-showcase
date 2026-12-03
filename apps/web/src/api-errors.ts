import { ApiError, ContractError, UNKNOWN_ERROR_CODE } from '@yufin/contracts';

// Textos de falha genérica (docs/ux/telas/login.md e shell.md). Cada tela trata antes os códigos
// que conhece (ex.: INVALID_CREDENTIALS no login; UNAUTHENTICATED vai para o handler global).

export const NETWORK_ERROR_MESSAGE = 'Sem conexão com o YuFin. Confira a internet e tente de novo.';
export const SERVER_ERROR_MESSAGE = 'O YuFin não respondeu. Tente de novo em instantes.';
export const REJECTED_MESSAGE = 'O YuFin recusou o pedido. Recarregue a página e tente de novo.';

/** `fetch` rejeita com `TypeError` quando não há rede (ou a requisição nem saiu). */
export function describeRequestError(error: unknown): string {
  if (error instanceof TypeError) return NETWORK_ERROR_MESSAGE;
  if (error instanceof ApiError) {
    // 5xx ou corpo fora do formato (ex.: proxy do Vite sem a API de pé): o servidor não respondeu.
    if (error.status >= 500 || error.code === UNKNOWN_ERROR_CODE) return SERVER_ERROR_MESSAGE;
    return REJECTED_MESSAGE;
  }
  if (error instanceof ContractError) return REJECTED_MESSAGE;
  return SERVER_ERROR_MESSAGE;
}
