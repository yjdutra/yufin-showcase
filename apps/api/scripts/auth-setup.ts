// `pnpm auth:setup [--railway]`: gera o hash da senha do login web (ADR 0010, revisão 2026-09-30).
//
// Pede a senha duas vezes sem eco (≥ 12 caracteres) e gera o hash argon2id (PHC).
// - Padrão (dev): imprime UMA vez `WEB_PASSWORD_HASH='…'` para colar no `.env`.
// - `--railway`: não imprime o hash; grava direto no serviço `yufin` do Railway com
//   `railway variable set WEB_PASSWORD_HASH --stdin --service yufin --skip-deploys` (o hash vai pelo
//   stdin, nunca na linha de comando), rodando na raiz do repositório (onde o `railway link` foi
//   feito). A saída do railway só aparece em caso de erro.
// A senha é lida de um terminal interativo (TTY), nunca de pipe; no modo padrão a saída também
// precisa ser um terminal, para o hash não ir parar em arquivo de log ou transcrição de agente.
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { hashPassword } from '../src/auth/password.ts';
import { REPO_ROOT } from '../src/config.ts';

const MIN_PASSWORD = 12;
const MAX_PASSWORD = 256;
const RAILWAY_SERVICE = 'yufin';
const VARIABLE = 'WEB_PASSWORD_HASH';

function die(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const { values } = parseArgs({
  options: { railway: { type: 'boolean', default: false } },
  allowPositionals: false,
});
const toRailway = values.railway;

if (!process.stdin.isTTY || (!toRailway && !process.stdout.isTTY)) {
  die(
    'auth:setup precisa de um terminal interativo (TTY) e não roda com entrada/saída redirecionada.\n' +
      'Rode no seu próprio terminal: pnpm auth:setup (dev) ou pnpm auth:setup --railway (produção).',
  );
}

/** Lê uma linha sem eco (raw mode). Ctrl+C aborta sem imprimir nada. */
function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = [...value].slice(0, -1).join('');
          continue;
        }
        if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

/** Grava o hash no Railway pelo stdin do CLI. Devolve a saída do railway em caso de falha. */
function setRailwayVariable(value: string): Promise<{ ok: true } | { ok: false; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      'railway',
      ['variable', 'set', VARIABLE, '--stdin', '--service', RAILWAY_SERVICE, '--skip-deploys'],
      { cwd: REPO_ROOT, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      output += chunk;
    });
    child.once('error', (err: NodeJS.ErrnoException) => {
      resolve({
        ok: false,
        output:
          err.code === 'ENOENT'
            ? 'CLI do Railway não encontrado no PATH (instale e rode `railway login`).'
            : err.message,
      });
    });
    child.once('close', (code) => {
      resolve(code === 0 ? { ok: true } : { ok: false, output: output.trim() });
    });
    child.stdin.end(value);
  });
}

process.stdout.write(
  `\nYuFin: senha do login web (${toRailway ? 'produção, Railway' : 'dev, .env'})\n\n`,
);

let password = '';
for (;;) {
  password = await readHidden(`Senha (mín. ${MIN_PASSWORD} caracteres): `);
  if ([...password].length < MIN_PASSWORD) {
    process.stdout.write(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.\n`);
    continue;
  }
  if (password.length > MAX_PASSWORD) {
    process.stdout.write(`A senha pode ter no máximo ${MAX_PASSWORD} caracteres.\n`);
    continue;
  }
  const again = await readHidden('Repita a senha: ');
  if (again === password) break;
  process.stdout.write('As senhas não conferem. De novo.\n');
}

const phc = await hashPassword(password);

if (toRailway) {
  const result = await setRailwayVariable(phc);
  if (!result.ok) {
    die(
      `Falha ao gravar ${VARIABLE} no Railway (serviço ${RAILWAY_SERVICE}):\n${result.output || 'erro sem mensagem'}`,
    );
  }
  process.stdout.write(`✔ Senha gravada no Railway (${VARIABLE}).\n`);
  process.exit(0);
}

process.stdout.write(
  '\nCopie a linha abaixo para o `.env` da raiz do repositório (ela não será mostrada de novo;\n' +
    'as aspas simples protegem os `$`):\n\n' +
    `${VARIABLE}='${phc}'\n\n` +
    'Reinicie o `pnpm dev` para valer. Trocar a senha derruba todas as sessões web abertas.\n',
);
process.exit(0);
