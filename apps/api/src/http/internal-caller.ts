import { AsyncLocalStorage } from 'node:async_hooks';
import { type ApiClient, createApiClient, injectTransport } from '@yufin/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Caller } from '../caller.ts';

// Caller interno não forjável (ADR 0008). Módulo interno da API: não reexportar no index do pacote.
const internalCaller = new AsyncLocalStorage<Caller>();

/**
 * Client tipado que chama a própria API via `app.inject`, identificado como `caller`. Única origem
 * da store: o wiring do MCP (`makeApiClient`), chamado só depois do `verify` do Bearer.
 */
export function createInternalApiClient(app: FastifyInstance, caller: Caller): ApiClient {
  const frozen: Caller = Object.freeze({ ...caller });
  return createApiClient(
    injectTransport((req) =>
      // `app.inject()` sem callback devolve um thenable (Chain do light-my-request) que só despacha
      // quando alguém chama `.then()`. Se o `.then()` vier do `await` do chamador, roda fora do
      // `run` e a store se perde. Chamar `.then()` aqui dentro despacha no contexto do caller.
      internalCaller.run(frozen, () => app.inject(req).then((res) => res)),
    ),
  );
}

/**
 * Caller interno da requisição: só existe se há store no contexto **e** a requisição é de fato um
 * `app.inject` (light-my-request marca `_lightMyRequest` no request cru). Requisição de rede nunca
 * obtém caller por aqui, mesmo que outro código tenha deixado uma store ativa.
 */
export function readInternalCaller(req: FastifyRequest): Caller | null {
  const store = internalCaller.getStore();
  if (store === undefined) return null;
  return '_lightMyRequest' in req.raw ? store : null;
}
