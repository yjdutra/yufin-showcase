import { createApiClient, fetchTransport } from '@yufin/contracts';

/** Client único da web: mesma origem (proxy do Vite em dev; a própria API em `pnpm serve`). */
export const api = createApiClient(fetchTransport());
