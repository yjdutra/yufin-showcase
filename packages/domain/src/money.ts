/**
 * Dinheiro em centavos inteiros (BRL).
 *
 * Invariantes de todo valor `Cents`:
 * - é um inteiro seguro (`Number.isSafeInteger`), nunca float;
 * - nunca é `-0` (normalizado para `0`), para que `Object.is` e comparações
 *   estruturais de teste tratem o zero de forma única.
 *
 * Toda operação valida as entradas e o resultado: se sair da faixa de inteiros
 * seguros (±2^53 − 1), lança `RangeError` em vez de perder precisão.
 */
export type Cents = number & { readonly __brand: 'Cents' };

/** Cria `Cents` a partir de um inteiro seguro. Lança `RangeError` para float, NaN, ±Infinity ou fora da faixa segura. `-0` vira `0`. */
export function cents(n: number): Cents {
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
    throw new RangeError(`Valor em centavos inválido (esperado inteiro seguro): ${String(n)}`);
  }
  return (n === 0 ? 0 : n) as Cents;
}

/** Verdadeiro se `n` é um inteiro seguro diferente de `-0`. */
export function isCents(n: unknown): n is Cents {
  return typeof n === 'number' && Number.isSafeInteger(n) && !Object.is(n, -0);
}

function assertCents(n: unknown, label: string): asserts n is Cents {
  if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
    throw new RangeError(`${label}: esperado inteiro seguro em centavos, recebido ${String(n)}`);
  }
}

/**
 * Soma exata. Se ambos os operandos são inteiros seguros e a soma real sai da
 * faixa segura, o resultado em ponto flutuante também sai (arredondamento
 * monotônico), então a checagem do resultado detecta o estouro.
 */
export function addCents(a: Cents, b: Cents): Cents {
  assertCents(a, 'addCents(a)');
  assertCents(b, 'addCents(b)');
  return cents(a + b);
}

export function subCents(a: Cents, b: Cents): Cents {
  assertCents(a, 'subCents(a)');
  assertCents(b, 'subCents(b)');
  return cents(a - b);
}

export function negateCents(a: Cents): Cents {
  assertCents(a, 'negateCents(a)');
  return cents(-a);
}

/** Soma de uma sequência; vazia = 0. Checa estouro a cada passo (um estouro intermediário lança, mesmo que parcelas seguintes o compensassem). */
export function sumCents(xs: Iterable<Cents>): Cents {
  let acc = cents(0);
  for (const x of xs) {
    acc = addCents(acc, x);
  }
  return acc;
}
