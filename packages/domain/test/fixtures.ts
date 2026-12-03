import { readFileSync } from 'node:fs';

/** Lê uma fixture sintética de `test/fixtures/nubank/` (nunca extrato real). */
export function nubankFixture(name: string): string {
  return readFileSync(new URL(`./fixtures/nubank/${name}`, import.meta.url), 'utf8');
}
