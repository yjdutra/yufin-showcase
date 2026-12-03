// `pnpm pluggy:setup`: grava Client ID, Client Secret e item ID do MeuPluggy em `.env.pluggy`
// (fora do git e do Docker). O Secret é digitado sem eco e nunca é impresso.
import { chmodSync, openSync, writeFileSync } from 'node:fs';
import { ReadStream, WriteStream } from 'node:tty';
import { authenticate, ENV_FILE, get, PluggyError } from './pluggy-lib.mjs';

// Lê direto do terminal (/dev/tty) em modo raw: não depende do stdin repassado pelo pnpm
// e permite digitar o Secret sem eco.
let fd;
try {
  fd = openSync('/dev/tty', 'r+');
} catch {
  console.error('✘ Rode este comando num terminal interativo (ex.: o terminal do VS Code).');
  process.exit(1);
}
const input = new ReadStream(fd);
const output = new WriteStream(fd);
input.setEncoding('utf8');
// Sequências de escape (setas, colagem com bracketed paste) não fazem parte do valor.
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC é justamente o que precisa ser removido.
const ESCAPES = /\x1b\[[0-9;?]*[~A-Za-z]/g;

// Fila única de teclas: o que chega antes da próxima pergunta (ex.: colagem com Enter) não se perde.
let pending = '';
let waiter = null;
input.setRawMode(true);
input.on('data', (chunk) => {
  pending += chunk.replace(ESCAPES, '');
  waiter?.();
});

const ask = (q, hidden) =>
  new Promise((resolve, reject) => {
    output.write(q);
    let value = '';
    const consume = () => {
      while (pending) {
        const ch = pending[0];
        pending = pending.slice(1);
        if (ch === '\r' || ch === '\n') {
          waiter = null;
          output.write('\n');
          resolve(value.trim());
          return;
        }
        if (ch === '\u0003') {
          waiter = null;
          output.write('\n');
          reject(new Error('cancelado'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value) {
            value = value.slice(0, -1);
            if (!hidden) output.write('\b \b');
          }
        } else if (ch >= ' ') {
          value += ch;
          if (!hidden) output.write(ch);
        }
      }
    };
    waiter = consume;
    consume();
  });
const closeTty = () => {
  input.setRawMode(false);
  input.destroy();
  output.destroy();
};

try {
  const clientId = await ask('Client ID (dashboard.pluggy.ai): ', false);
  const clientSecret = await ask(
    'Client Secret (não aparece enquanto digita; cole e aperte Enter): ',
    true,
  );
  const itemId = await ask('Item ID da conexão MeuPluggy: ', false);
  closeTty();
  if (!clientId || !clientSecret || !itemId) {
    console.error('✘ Preencha os três campos.');
    process.exit(1);
  }
  const apiKey = await authenticate(clientId, clientSecret);
  const accounts = await get(apiKey, '/accounts', { itemId });
  writeFileSync(
    ENV_FILE,
    `PLUGGY_CLIENT_ID=${clientId}\nPLUGGY_CLIENT_SECRET=${clientSecret}\nPLUGGY_ITEM_ID=${itemId}\n`,
    { mode: 0o600 },
  );
  chmodSync(ENV_FILE, 0o600);
  console.log(`✔ ok, conectado: ${accounts.results?.length ?? 0} contas`);
  console.log('Próximo passo: pnpm pluggy:spike');
} catch (e) {
  closeTty();
  const msg =
    e instanceof PluggyError
      ? e.message
      : e instanceof Error && e.message === 'cancelado'
        ? 'Cancelado.'
        : 'Falha inesperada ao validar.';
  console.error(`✘ ${msg}`);
  console.error('Nada foi gravado.');
  process.exit(1);
}
