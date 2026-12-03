import type { AnyEndpoint, ApiClient, Status } from '@yufin/contracts';

/** Resposta válida de `/api/status` para testes (canal `mcp`). */
export function sampleStatus(overrides: Partial<Status> = {}): Status {
  return {
    app: { name: 'yufin', version: '0.0.0-test', env: 'test' },
    db: { driver: 'pglite', migrationsApplied: 2, lastMigration: '0001_audit' },
    time: { now: '2026-09-30T15:00:00.000Z', today: '2026-09-30', timeZone: 'America/Sao_Paulo' },
    caller: { channel: 'mcp' },
    dashboardUrl: 'https://yufin.example.com',
    ...overrides,
  };
}

type Handler = (input: unknown) => unknown;

/**
 * `ApiClient` falso: responde por `endpoint.id`. Um handler que lança simula erro da API
 * (`ApiError`, `ContractError` ou falha inesperada). Registra as chamadas em `calls`.
 */
export function fakeApi(handlers: Record<string, Handler>): ApiClient & {
  calls: Array<{ id: string; input: unknown }>;
} {
  const calls: Array<{ id: string; input: unknown }> = [];
  return {
    calls,
    async call(endpoint: AnyEndpoint, input: unknown) {
      calls.push({ id: endpoint.id, input });
      const handler = handlers[endpoint.id];
      if (!handler) throw new Error(`fakeApi: sem handler para ${endpoint.id}`);
      return handler(input);
    },
  } as ApiClient & { calls: Array<{ id: string; input: unknown }> };
}
