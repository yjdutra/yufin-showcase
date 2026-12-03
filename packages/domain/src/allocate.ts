import { type Cents, cents } from './money.ts';

/**
 * Representa um double finito não negativo como fração exata `n / 2^k`.
 * Multiplicar por 2 é exato em ponto flutuante, e um double não inteiro é
 * sempre < 2^52, então o laço não estoura (no máximo 1074 iterações).
 */
function toDyadic(w: number): { n: bigint; k: number } {
  let x = w;
  let k = 0;
  while (!Number.isInteger(x)) {
    x *= 2;
    k += 1;
  }
  return { n: BigInt(x), k };
}

/**
 * Rateia `total` proporcionalmente a `weights` pelo método do maior resto
 * (Hamilton), com aritmética exata (BigInt).
 *
 * - Σ resultado = `total`, sempre.
 * - Cada parte é `floor(|total|·wᵢ/W)` ou esse valor + 1 (em módulo).
 * - Os centavos que sobram vão para os maiores restos; empate → menor índice.
 *   Com pesos iguais, o resíduo fica nas primeiras posições
 *   (ex.: 100 em 3 → [34, 33, 33]).
 * - Peso zero recebe sempre 0.
 * - Total negativo é simétrico: `allocate(-t, w) = -allocate(t, w)` (o resíduo
 *   cai nas mesmas posições que no positivo; útil para estornos espelharem a
 *   compra original).
 * - Pesos podem ser fracionários (qualquer double finito ≥ 0), tratados como
 *   frações exatas.
 *
 * Lança `RangeError` se `total` não é inteiro seguro, se algum peso é negativo
 * ou não finito, ou se nenhum peso é > 0 (inclui lista vazia).
 */
export function allocate(total: Cents, weights: readonly number[]): Cents[] {
  if (typeof total !== 'number' || !Number.isSafeInteger(total)) {
    throw new RangeError(`allocate: total inválido (esperado inteiro seguro): ${String(total)}`);
  }
  weights.forEach((w, i) => {
    if (typeof w !== 'number' || !Number.isFinite(w) || w < 0) {
      throw new RangeError(`allocate: peso inválido no índice ${i}: ${String(w)}`);
    }
  });
  if (!weights.some((w) => w > 0)) {
    throw new RangeError('allocate: é preciso ao menos um peso maior que zero');
  }

  // Denominador comum 2^K para todos os pesos → inteiros exatos.
  const dyadic = weights.map(toDyadic);
  const maxK = dyadic.reduce((acc, d) => (d.k > acc ? d.k : acc), 0);
  const scaled = dyadic.map((d) => d.n << BigInt(maxK - d.k));
  const sumW = scaled.reduce((acc, w) => acc + w, 0n);

  const sign = total < 0 ? -1n : 1n;
  const abs = BigInt(total) * sign;

  const base = scaled.map((w) => (abs * w) / sumW);
  const rem = scaled.map((w) => (abs * w) % sumW);
  let leftover = abs - base.reduce((acc, b) => acc + b, 0n);

  // Maior resto primeiro; empate → menor índice (sort é estável, mas o
  // desempate explícito deixa a regra independente disso).
  const order = rem
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));

  for (const { i } of order) {
    if (leftover === 0n) break;
    base[i] = (base[i] ?? 0n) + 1n;
    leftover -= 1n;
  }

  return base.map((b) => cents(Number(b * sign)));
}
