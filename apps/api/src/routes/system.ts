import { ApiError, AuthErrorCode, endpoints } from '@yufin/contracts';
import { civilDateAt, SAO_PAULO } from '@yufin/domain';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.ts';
import type { DbHandle } from '../db/client.ts';
import { readMigrationState } from '../db/migrate.ts';
import { registerEndpoint } from '../http/register-endpoint.ts';
import { APP_NAME, APP_VERSION } from '../version.ts';

export interface SystemRouteDeps {
  config: Pick<Config, 'env' | 'commit' | 'publicOrigin'>;
  db: DbHandle;
  clock: () => Date;
}

export function registerSystemRoutes(app: FastifyInstance, deps: SystemRouteDeps): void {
  registerEndpoint(app, endpoints.health, async () => ({ status: 'ok' as const }));

  registerEndpoint(app, endpoints.status, async (_input, { caller }) => {
    // O auth-gate já barra anônimos; a checagem aqui só estreita o tipo.
    if (caller === null)
      throw new ApiError(401, AuthErrorCode.UNAUTHENTICATED, 'Autenticação necessária.');

    const now = deps.clock();
    const migrations = await readMigrationState(deps.db);
    return {
      app: {
        name: APP_NAME,
        version: APP_VERSION,
        ...(deps.config.commit === undefined ? {} : { commit: deps.config.commit }),
        env: deps.config.env,
      },
      db: {
        driver: deps.db.driver,
        migrationsApplied: migrations.applied,
        lastMigration: migrations.last,
      },
      time: {
        now: now.toISOString(),
        today: civilDateAt(now, SAO_PAULO),
        timeZone: SAO_PAULO,
      },
      caller: { channel: caller.channel },
      dashboardUrl: deps.config.publicOrigin ?? null,
    };
  });
}
