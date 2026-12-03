/**
 * Primeiro módulo avaliado pelo `main.ts` (import de efeito colateral, antes dos demais): tira do
 * ambiente do processo as credenciais que só servem ao preDeploy (`migrate.ts`). O Railway as
 * compartilha com o serviço (ADR 0011). `delete process.env.X` não basta: o bloco de ambiente
 * original continua em `/proc/self/environ`, legível pelo mesmo uid. Por isso, se alguma estiver
 * presente, o processo se reexecuta (`process.execve`, Node 24: mesmo pid, imagem nova) com o
 * ambiente sem elas. Sem as variáveis (dev, testes) nada acontece.
 */

export const BOOT_ONLY_ENV = ['MIGRATION_DATABASE_URL', 'APP_DB_PASSWORD'] as const;
/** Marca a imagem reexecutada: impede laço se algo reinjetar as variáveis (ex.: `NODE_OPTIONS`). */
export const SCRUBBED_MARKER = 'YUFIN_BOOT_ENV_SCRUBBED';

/** Flags do Node que recarregariam um arquivo `.env` (e as variáveis) na reexecução. */
const ENV_FILE_FLAGS = ['--env-file', '--env-file-if-exists'];

/** `execArgv` sem `--env-file[-if-exists]` (formas `=valor` e valor separado). Pura. */
export function execArgvWithoutEnvFile(execArgv: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < execArgv.length; i++) {
    const arg = execArgv[i] as string;
    if (ENV_FILE_FLAGS.includes(arg)) {
      i++; // descarta também o valor separado
      continue;
    }
    if (ENV_FILE_FLAGS.some((flag) => arg.startsWith(`${flag}=`))) continue;
    out.push(arg);
  }
  return out;
}

/** Cópia do ambiente sem as credenciais do preDeploy, com a marca de reexecução. Pura. */
export function scrubbedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || (BOOT_ONLY_ENV as readonly string[]).includes(key)) continue;
    out[key] = value;
  }
  out[SCRUBBED_MARKER] = '1';
  return out;
}

function scrubProcessEnv(): void {
  const present = BOOT_ONLY_ENV.some((key) => process.env[key] !== undefined);
  if (!present) return;
  const script = process.argv[1];
  // `execve` é opcional nos tipos (ausente fora de POSIX e em workers).
  const execve = process.execve?.bind(process);
  if (process.env[SCRUBBED_MARKER] === undefined && script !== undefined) {
    try {
      if (execve === undefined) throw new Error('process.execve indisponível nesta plataforma');
      // Só retorna se falhar: cai na defesa abaixo.
      execve(
        process.execPath,
        [
          process.execPath,
          ...execArgvWithoutEnvFile(process.execArgv),
          script,
          ...process.argv.slice(2),
        ],
        scrubbedEnv(process.env),
      );
    } catch (err) {
      console.error(
        'aviso: reexecução sem as credenciais do preDeploy falhou; seguem em /proc/self/environ:',
        err instanceof Error ? err.message : err,
      );
    }
  } else {
    console.error(
      'aviso: credenciais do preDeploy reapareceram após a reexecução (NODE_OPTIONS?); ' +
        'removidas só de process.env',
    );
  }
  // Defesa: some ao menos do `process.env` (o `main.ts` também as tira da config).
  for (const key of BOOT_ONLY_ENV) delete process.env[key];
}

scrubProcessEnv();
