import { endpoints } from '@yufin/contracts';
import type { FastifyInstance } from 'fastify';
import { registerEndpoint as route } from '../http/register-endpoint.ts';
import type { SyncRuntime } from '../services/sync-runtime.ts';
import { need } from './ledger.ts';

/**
 * Rotas da sincronização com o MeuPluggy (Etapa 05, ADR 0017). `sync.run` usa o canal do caller
 * (web: botão "Atualizar agora"; mcp: `sync_now`); o agendador usa `system`/`pluggy-sync`.
 */
export function registerSyncRoutes(app: FastifyInstance, deps: { sync: SyncRuntime }): void {
  route(app, endpoints.syncStatus, async () => deps.sync.status());
  route(app, endpoints.syncRun, async ({ body }, { caller }) =>
    deps.sync.run(need(caller), 'manual', body.dryRun),
  );
}
