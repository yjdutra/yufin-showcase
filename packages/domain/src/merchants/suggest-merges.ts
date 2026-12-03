import { PIX_MERCHANT_PREFIX } from './merchant.ts';

/**
 * Sugere chaves de entidade que provavelmente são a mesma (variações de app de transporte, "VALE
 * XPTOS BEBID" × "XPTO BEBIDAS", nome de Pix truncado…). O Claude usa a lista para propor merges ao
 * Yuri; **nada é juntado sozinho**.
 *
 * Pontuação de 0 a 1 (2 casas), o máximo destes sinais:
 * - `compact` (1,00): iguais sem espaços e sem tokens de ruído ("CLUBE EXEMPLO JUN" ×
 *   "CLUBE EXEMPLO JUL"; "ZOOM RIDES" × "ZOOMRIDES");
 * - `tokens`: 0,8 × cobertura ponderada da chave **menor** + 0,2 × cobertura da maior. Token casa
 *   se é igual (1) ou se um é prefixo do outro com ≥ 4 letras (0,9 se cobre ≥ 60% do maior,
 *   senão 0,8: XPTO × XPTOS, ZOOM × ZOOMRIDES). Palavras genéricas (BEBIDAS, RESTAURANTE,
 *   plataformas…) pesam 0,3; se só elas casam, a nota fica limitada a 0,5. Pix × Pix com o
 *   1º nome diferente também fica em 0,5 (sobrenome igual não junta duas pessoas);
 * - `prefix`: maior prefixo comum das formas compactas (sem genéricos) ≥ 5 letras: 0,8 × prefixo
 *   ÷ menor comprimento ("BAZARIUM" × "BAZARIODIAS" = 0,6).
 * - Pix × compra (`PIX:X` × `X`) vale 0,9 × a nota (mesma empresa recebendo por canais
 *   diferentes é comum, mas menos certo).
 *
 * Saída: pares com nota ≥ `minScore` (padrão 0,6), em ordem decrescente de nota, e os grupos
 * (componentes conexos desses pares), para propor "juntar estas 4 chaves" de uma vez.
 */

export interface MergePair {
  readonly a: string;
  readonly b: string;
  readonly score: number;
  readonly reasons: readonly string[];
}

export interface MergeGroup {
  readonly keys: readonly string[];
  /** Menor nota entre os pares que formam o grupo (o elo mais fraco). */
  readonly minScore: number;
}

export interface MergeSuggestions {
  readonly pairs: readonly MergePair[];
  readonly groups: readonly MergeGroup[];
}

export interface MergeOptions {
  readonly minScore?: number;
  /** Teto de chaves (O(n²)). Padrão 5 000. */
  readonly maxKeys?: number;
}

/** Tokens descartados na comparação (conectivos, sufixos societários, meses, numerais). */
export const MERGE_NOISE_TOKENS: ReadonlySet<string> = new Set([
  'DE',
  'DA',
  'DO',
  'DAS',
  'DOS',
  'E',
  'LTDA',
  'ME',
  'EIRELI',
  'EPP',
  'SA',
  'S',
  'A',
  'COM',
  'BR',
  'NUPAY',
  'HELP',
  'JAN',
  'FEV',
  'MAR',
  'ABR',
  'MAI',
  'JUN',
  'JUL',
  'AGO',
  'SET',
  'OUT',
  'NOV',
  'DEZ',
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
]);

/** Tokens genéricos: casam muita coisa diferente, então pesam pouco. */
export const MERGE_GENERIC_TOKENS: ReadonlySet<string> = new Set([
  'IFOOD',
  '99FOOD',
  'MERCADOLIVRE',
  'SHOPEE',
  'AMAZON',
  'BEBIDAS',
  'BEBIDA',
  'BEBID',
  'RESTAURANTE',
  'LANCHES',
  'LANCHONETE',
  'BURGER',
  'BURGUER',
  'PIZZA',
  'ACAI',
  'BAR',
  'GRILL',
  'SUPERMERCADO',
  'MERCADO',
  'ATACADO',
  'ATACAREJ',
  'EMPORIO',
  'PADARIA',
  'PANIFICADORA',
  'FARMACIA',
  'DROGARIA',
  'LOJA',
  'LOJAS',
  'STORE',
  'SHOPPING',
  'DISTRIBUIDORA',
  'DISTRIBUIDO',
  'COMERCIO',
  'SERVICOS',
  'PAGAMENTOS',
  'INSTITUICAO',
  'GOIANIA',
  'BRASIL',
  'CENTRO',
  'PRODUTOS',
  'GASTRONOMIA',
]);

interface Prepared {
  readonly key: string;
  readonly pix: boolean;
  readonly tokens: readonly string[];
  /** Tokens específicos (sem os genéricos) colados; se só há genéricos, todos colados. */
  readonly compact: string;
}

function prepare(key: string): Prepared {
  const pix = key.startsWith(PIX_MERCHANT_PREFIX);
  const body = (pix ? key.slice(PIX_MERCHANT_PREFIX.length) : key)
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ');
  const all = body.split(' ').filter((t) => t !== '');
  let tokens = [...new Set(all.filter((t) => t.length > 1 && !MERGE_NOISE_TOKENS.has(t)))];
  if (tokens.length === 0) tokens = [...new Set(all)];
  const specific = tokens.filter((t) => !MERGE_GENERIC_TOKENS.has(t));
  return { key, pix, tokens, compact: (specific.length > 0 ? specific : tokens).join('') };
}

/** 1 se iguais; prefixo com ≥ 4 letras: 0,9 se cobre ≥ 60% do maior, senão 0,8; senão 0. */
function tokenSim(x: string, y: string): number {
  if (x === y) return 1;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (s.length < 4 || !/[A-Z]/.test(s) || !l.startsWith(s)) return 0;
  return s.length / l.length >= 0.6 ? 0.9 : 0.8;
}

const weight = (t: string) => (MERGE_GENERIC_TOKENS.has(t) ? 0.3 : 1);

/**
 * Cobertura ponderada: 0,8 × (quanto da chave menor casou) + 0,2 × (quanto da maior casou).
 * Só genéricos casando → no máximo 0,5. Pix × Pix com o 1º nome diferente → no máximo 0,5
 * (sobrenome igual não faz duas pessoas virarem uma).
 */
function tokenScore(a: Prepared, b: Prepared): number {
  const [small, large] = a.tokens.length <= b.tokens.length ? [a, b] : [b, a];
  if (small.tokens.length === 0 || large.tokens.length === 0) return 0;
  const used = new Map<number, number>();
  let smallTotal = 0;
  let smallGot = 0;
  let specific = false;
  for (const t of small.tokens) {
    const w = weight(t);
    smallTotal += w;
    let best = 0;
    let bestIdx = -1;
    large.tokens.forEach((u, i) => {
      if (used.has(i)) return;
      const sim = tokenSim(t, u);
      if (sim > best) {
        best = sim;
        bestIdx = i;
      }
    });
    if (bestIdx >= 0) {
      used.set(bestIdx, best);
      // Casar com um genérico do outro lado vale como genérico.
      const wPair = Math.min(w, weight(large.tokens[bestIdx] ?? ''));
      smallGot += wPair * best;
      if (wPair === 1) specific = true;
    }
  }
  let largeTotal = 0;
  let largeGot = 0;
  large.tokens.forEach((u, i) => {
    const w = weight(u);
    largeTotal += w;
    largeGot += w * (used.get(i) ?? 0);
  });
  let score = 0.8 * (smallGot / smallTotal) + 0.2 * (largeGot / largeTotal);
  if (!specific) score = Math.min(score, 0.5);
  if (a.pix && b.pix && tokenSim(a.tokens[0] ?? '', b.tokens[0] ?? '') === 0) {
    score = Math.min(score, 0.5);
  }
  return score;
}

const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

function commonPrefix(x: string, y: string): number {
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  return i;
}

function pairScore(a: Prepared, b: Prepared): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  if (a.compact !== '' && a.compact === b.compact) {
    score = 1;
    reasons.push('mesmo nome sem espaços e sem sufixos');
  }
  const ts = tokenScore(a, b);
  if (ts > 0) {
    if (ts > score) score = ts;
    reasons.push(`palavras em comum (${ts.toFixed(2)})`);
  }
  const cp = commonPrefix(a.compact, b.compact);
  if (cp >= 5) {
    const ps = (0.8 * cp) / Math.min(a.compact.length, b.compact.length);
    if (ps > score) score = ps;
    reasons.push(`começam igual (${cp} letras)`);
  }
  if (a.pix !== b.pix && score > 0) {
    score *= 0.9;
    reasons.push('um é Pix e o outro é compra');
  }
  return { score: Math.round(score * 100) / 100, reasons };
}

export function suggestMerchantMerges(
  keys: readonly string[],
  options: MergeOptions = {},
): MergeSuggestions {
  const minScore = options.minScore ?? 0.6;
  const maxKeys = options.maxKeys ?? 5000;
  const unique = [...new Set(keys)].sort();
  if (unique.length > maxKeys) {
    throw new RangeError(`suggestMerchantMerges: ${unique.length} chaves (máximo ${maxKeys})`);
  }
  const prepared = unique.map(prepare);
  const pairs: MergePair[] = [];
  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const a = prepared[i] as Prepared;
      const b = prepared[j] as Prepared;
      const { score, reasons } = pairScore(a, b);
      if (score >= minScore) pairs.push({ a: a.key, b: b.key, score, reasons });
    }
  }
  pairs.sort((x, y) => y.score - x.score || cmp(x.a, y.a) || cmp(x.b, y.b));

  // Grupos: componentes conexos (union-find).
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    parent.set(k, r);
    return r;
  };
  for (const p of pairs) {
    if (!parent.has(p.a)) parent.set(p.a, p.a);
    if (!parent.has(p.b)) parent.set(p.b, p.b);
    const ra = find(p.a);
    const rb = find(p.b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const byRoot = new Map<string, { keys: string[]; minScore: number }>();
  for (const p of pairs) {
    const r = find(p.a);
    const g = byRoot.get(r) ?? { keys: [], minScore: 1 };
    for (const k of [p.a, p.b]) if (!g.keys.includes(k)) g.keys.push(k);
    g.minScore = Math.min(g.minScore, p.score);
    byRoot.set(r, g);
  }
  const groups = [...byRoot.values()]
    .map((g) => ({ keys: g.keys.sort(), minScore: g.minScore }))
    .sort(
      (x, y) =>
        y.keys.length - x.keys.length ||
        y.minScore - x.minScore ||
        cmp(x.keys[0] ?? '', y.keys[0] ?? ''),
    );
  return { pairs, groups };
}
