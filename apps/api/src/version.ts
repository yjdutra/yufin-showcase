import { readFileSync } from 'node:fs';

/** Nome da aplicação exposto no `/api/status`. */
export const APP_NAME = 'yufin';

/** Versão do `@yufin/api` (lida do package.json uma vez, no carregamento). Usada no status e no MCP. */
export const APP_VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;
