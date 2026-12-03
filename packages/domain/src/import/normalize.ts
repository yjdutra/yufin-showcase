import type { Installment } from './types.ts';

/**
 * Normalização de descrições de extrato Nubank.
 *
 * `normalizeDescription(raw)` devolve:
 * - `key`: chave canônica para agrupar e casar regras de categoria. Só `[A-Z0-9 ]`, espaços
 *   simples, nunca vazia. **Idempotente**: `normalizeDescription(k).key === k` para toda chave `k`
 *   produzida aqui (propriedade testada com fast-check). Mudar esta função muda as chaves de
 *   idempotência `v1` (ADR 0013): exige `v2`.
 * - `kind`: tipo da linha reconhecido no texto (independe da entidade; `classifyNubankLine`
 *   combina com a entidade).
 * - `counterparty`/`docKind`: Pix e transferências (nome normalizado; documento descartado).
 * - `platform`: marketplace/delivery do prefixo (`IFD*` → IFOOD…), mantido também na chave.
 * - `installment`: sufixo " - Parcela k/N" ou " - k/N" (1 ≤ k ≤ N), retirado da chave.
 * - `ref`: em `IOF de "X"` e `Estorno de "X" (…)`, o título original X (texto bruto, trim).
 *
 * Texto de extrato é dado não confiável: aqui ele só é transformado, nunca interpretado.
 */

export type DescriptionKind =
  /** Compra comum (cartão) ou lançamento não reconhecido (conta). */
  | 'generic'
  /** Cartão: "Pagamento recebido". */
  | 'card_payment'
  /** Conta: "Pagamento de fatura". */
  | 'invoice_payment'
  /** Cartão: "Pix no Crédito - <nome>". */
  | 'pix_credit'
  /** Conta: "Valor adicionado na conta por cartão de crédito" (perna do Pix no crédito). */
  | 'pix_credit_deposit'
  /** Cartão: "Limite convertido em saldo na sua conta do Nubank". */
  | 'credit_limit_conversion'
  /** Cartão: `IOF de "X"`. */
  | 'iof'
  /** Cartão: `Estorno de "X" (…)`. */
  | 'refund'
  /** Cartão: "Parcelamento de Fatura (…)". */
  | 'invoice_installment'
  /** Conta: "Transferência enviada pelo Pix - …". */
  | 'pix_sent'
  /** Conta: "Transferência recebida pelo Pix - …". */
  | 'pix_received'
  /** Conta: "Transferência enviada - …" (sem Pix). */
  | 'transfer_sent'
  /** Conta: "Transferência Recebida - …" (sem Pix). */
  | 'transfer_received'
  /** Conta: "Crédito em conta" (origem desconhecida: a classificar). */
  | 'account_credit'
  /** Conta: "Resgate RDB", "Dinheiro resgatado", "Resgate (da) Caixinha…" (reserva → conta). */
  | 'reserve_redemption'
  /** Conta: "Aplicação RDB", "Dinheiro guardado", "Aplicação (na) Caixinha…" (conta → reserva). */
  | 'reserve_deposit'
  /** Conta: "Caixinha…" sem verbo: o sentido vem do sinal (saída da conta = guardou). */
  | 'reserve_movement';

export interface NormalizedDescription {
  readonly key: string;
  readonly kind: DescriptionKind;
  readonly counterparty?: string;
  readonly docKind?: 'cpf' | 'cnpj';
  readonly platform?: string;
  readonly installment?: Installment;
  readonly ref?: string;
}

/** Chave usada quando não sobra nenhum caractere útil. */
export const EMPTY_DESCRIPTION_KEY = 'SEM DESCRICAO';

/**
 * Prefixos de gateway/adquirente descartados (`MP *LOJA` → `LOJA`). Significado de cada sigla
 * **[a confirmar]**; tabela configurável por versão de chave.
 */
export const GATEWAY_PREFIXES: readonly string[] = [
  'DL',
  'MP',
  'PG',
  'EBN',
  'PB',
  'EC',
  'ZIG',
  'IG',
  'MTD',
  'JIM.COM',
];

/** Prefixos de plataforma: guardados em `platform` e mantidos na chave com o nome canônico. */
export const PLATFORM_PREFIXES: Readonly<Record<string, string>> = {
  IFD: 'IFOOD',
  '99FOOD': '99FOOD',
  MERCADOLIVRE: 'MERCADOLIVRE',
  MERCADO: 'MERCADOLIVRE',
  SHOPEE: 'SHOPEE',
  AMAZONMKTPLC: 'AMAZON',
  AMAZON: 'AMAZON',
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const GATEWAY_RE = new RegExp(`^(?:${GATEWAY_PREFIXES.map(escapeRe).join('|')})\\s?\\*\\s?`);
const PLATFORM_RE = new RegExp(
  `^(${Object.keys(PLATFORM_PREFIXES)
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)
    .join('|')})\\s?\\*\\s?`,
);

// Sufixo de parcela: " - Parcela 2/10" ou " - 3/4" (até 2 dígitos).
const INSTALLMENT_RE = /^(.*?)\s+-\s+(?:parcela\s+)?(\d{1,2})\/(\d{1,2})$/i;

/**
 * Separa o sufixo de parcela do título. Só é parcela se 1 ≤ k ≤ N (`0/3` e `4/3` não são);
 * nesse caso o texto volta inteiro.
 */
export function splitInstallmentSuffix(text: string): {
  base: string;
  installment?: Installment;
} {
  const t = text.trim();
  const m = INSTALLMENT_RE.exec(t);
  if (m) {
    const k = Number(m[2]);
    const n = Number(m[3]);
    const base = (m[1] ?? '').trim();
    if (k >= 1 && k <= n && base !== '') return { base, installment: { number: k, count: n } };
  }
  return { base: t };
}

/** Sem acento, maiúsculas, espaços colapsados. Mantém pontuação (usada pelos padrões). */
export function foldText(s: string): string {
  const strip = (x: string) => x.normalize('NFKD').replace(/\p{M}/gu, '');
  return strip(strip(s).toUpperCase()).replace(/\s+/gu, ' ').trim();
}

// --- limpeza da chave (ver a prova de idempotência no teste de propriedade) ---

const DOC_PATTERNS: readonly RegExp[] = [
  /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, // CNPJ completo
  /\d{3}\.\d{3}\.\d{3}-\d{2}/g, // CPF completo
  /[•*]{3}\.\d{3}\.\d{3}-[•*]{2}/g, // CPF mascarado do Nubank
  /\b\d{2}\.\d{3}\.\d{3}\b/g, // raiz de CNPJ (MEI no nome)
];

/** D: tira documentos, troca pontuação por espaço, colapsa, tira 8·k dígitos colados no início (MEI). */
function stripNoise(folded: string): string {
  let s = folded;
  for (const re of DOC_PATTERNS) s = s.replace(re, ' ');
  s = s
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  return s.replace(/^(?:\d{8})+(?=[A-Z])/, '').trim();
}

/** F: descarta tokens numéricos longos (≥ 5 dígitos) e alfanuméricos com ≥ 4 dígitos (pedidos). */
function dropIdTokens(s: string): string {
  return s
    .split(' ')
    .filter((tok) => {
      if (tok === '') return false;
      if (/^\d{5,}$/.test(tok)) return false;
      const digits = tok.replace(/\D/g, '').length;
      return !(digits >= 4 && /[A-Z]/.test(tok));
    })
    .join(' ');
}

/** Limpeza estrita (pode dar vazio): usada em pedaços que vão compor uma chave. */
function cleanPart(folded: string): string {
  return dropIdTokens(stripNoise(folded));
}

/** Limpeza da chave inteira, com recuos para nunca dar vazio. */
function cleanWhole(folded: string): string {
  const d = stripNoise(folded);
  const f = dropIdTokens(d);
  if (f !== '') return f;
  if (d !== '') return d;
  // Só documentos e pontuação: usa os dígitos, ainda filtrados (documentos colados formam tokens
  // longos que um 2º passe removeria).
  const basic = folded
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  const fb = dropIdTokens(basic);
  if (fb !== '') return fb;
  return basic !== '' ? basic : EMPTY_DESCRIPTION_KEY;
}

const withPrefix = (prefix: string, part: string) => (part === '' ? prefix : `${prefix} ${part}`);

/** Caminho da compra: tira gateway, separa plataforma e limpa. `strict` não aplica os recuos. */
function merchantKey(folded: string, strict: boolean): { key: string; platform?: string } {
  const g = folded.replace(GATEWAY_RE, '');
  const pm = PLATFORM_RE.exec(g);
  if (pm) {
    const platform = PLATFORM_PREFIXES[pm[1] ?? ''] ?? '';
    return { key: withPrefix(platform, cleanPart(g.slice(pm[0].length))), platform };
  }
  return { key: strict ? cleanPart(g) : cleanWhole(g) };
}

// Tipos reconhecidos pela chave já limpa (sem pontuação): a chave é a constante.
const CONSTANT_KINDS: readonly { re: RegExp; kind: DescriptionKind; key: string }[] = [
  { re: /^PAGAMENTO RECEBIDO$/, kind: 'card_payment', key: 'PAGAMENTO RECEBIDO' },
  { re: /^PAGAMENTO DE FATURA$/, kind: 'invoice_payment', key: 'PAGAMENTO DE FATURA' },
  { re: /^CREDITO EM CONTA$/, kind: 'account_credit', key: 'CREDITO EM CONTA' },
  {
    re: /^LIMITE CONVERTIDO EM SALDO\b/,
    kind: 'credit_limit_conversion',
    key: 'LIMITE CONVERTIDO EM SALDO',
  },
  { re: /^PARCELAMENTO DE FATURA\b/, kind: 'invoice_installment', key: 'PARCELAMENTO DE FATURA' },
  {
    re: /^VALOR ADICIONADO NA CONTA POR CARTAO DE CREDITO\b/,
    kind: 'pix_credit_deposit',
    key: 'VALOR ADICIONADO NA CONTA POR CARTAO DE CREDITO',
  },
  { re: /^RESGATE RDB$/, kind: 'reserve_redemption', key: 'RESGATE RDB' },
  { re: /^APLICACAO RDB$/, kind: 'reserve_deposit', key: 'APLICACAO RDB' },
];

/**
 * Variações de linha da Caixinha (reserva), testadas na chave já limpa **depois** de Pix e
 * transferências (um Pix para uma pessoa nunca chega aqui). Ao contrário de `CONSTANT_KINDS`, a
 * chave **não muda** (fica a chave natural): assim nenhuma chave de idempotência v1 nem de
 * entidade existente se altera. Só a conta corrente as trata como reserva (`classifyNubankLine`);
 * no cartão continuam compra. Títulos exatos do Nubank **[a confirmar]** na próxima importação.
 */
const RESERVE_PATTERNS: readonly { re: RegExp; kind: DescriptionKind }[] = [
  { re: /^(?:DINHEIRO GUARDADO|APLICACAO RDB)\b/, kind: 'reserve_deposit' },
  { re: /^(?:APLICACAO|DEPOSITO) (?:(?:NA|EM|DA|NUMA) )?CAIXINHAS?\b/, kind: 'reserve_deposit' },
  { re: /^(?:DINHEIRO RESGATADO|RESGATE RDB)\b/, kind: 'reserve_redemption' },
  { re: /^RESGATE (?:(?:NA|DA|DE|EM) )?CAIXINHAS?\b/, kind: 'reserve_redemption' },
  { re: /^CAIXINHAS?\b/, kind: 'reserve_movement' },
];

const PIX_CREDIT_RE = /^PIX NO CREDITO - (.+)$/;
const IOF_RE = /^IOF de "(.+)"$/i;
const REFUND_RE = /^Estorno de "(.+)"(?: \(.*\))?$/i;
const TRANSFER_RE = /^TRANSFERENCIA (ENVIADA|RECEBIDA)( PELO PIX)? - (.+)$/;
const DOC_ANCHOR_RE =
  /^(.+?) - ([•*]{3}\.\d{3}\.\d{3}-[•*]{2}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})(?: - .*)?$/;

function parseCounterparty(rest: string): { name: string; docKind?: 'cpf' | 'cnpj' } {
  // O nome do banco às vezes contém " - ": ancora no documento em vez de fazer split.
  const m = DOC_ANCHOR_RE.exec(rest);
  if (m) {
    const doc = m[2] ?? '';
    return { name: cleanPart(m[1] ?? ''), docKind: doc.includes('/') ? 'cnpj' : 'cpf' };
  }
  return { name: cleanPart(rest.split(' - ')[0] ?? '') };
}

export function normalizeDescription(raw: string): NormalizedDescription {
  const text = typeof raw === 'string' ? raw.replace(/\s+/gu, ' ').trim() : '';
  const { base: rawBase, installment } = splitInstallmentSuffix(text);
  const inst = installment ? { installment } : {};
  const folded = foldText(rawBase);

  const iof = IOF_RE.exec(rawBase);
  if (iof) {
    const ref = (iof[1] ?? '').trim();
    const m = merchantKey(foldText(ref), true);
    return { key: withPrefix('IOF', m.key), kind: 'iof', ref, ...inst };
  }
  const refund = REFUND_RE.exec(rawBase);
  if (refund) {
    const ref = (refund[1] ?? '').trim();
    const m = merchantKey(foldText(ref), true);
    return { key: withPrefix('ESTORNO', m.key), kind: 'refund', ref, ...inst };
  }
  const pixCredit = PIX_CREDIT_RE.exec(folded);
  if (pixCredit) {
    const counterparty = cleanPart(pixCredit[1] ?? '');
    return {
      key: withPrefix('PIX NO CREDITO', counterparty),
      kind: 'pix_credit',
      ...(counterparty !== '' ? { counterparty } : {}),
      ...inst,
    };
  }
  const transfer = TRANSFER_RE.exec(folded);
  if (transfer) {
    const sent = transfer[1] === 'ENVIADA';
    const pix = transfer[2] !== undefined;
    const kind: DescriptionKind = pix
      ? sent
        ? 'pix_sent'
        : 'pix_received'
      : sent
        ? 'transfer_sent'
        : 'transfer_received';
    const { name, docKind } = parseCounterparty(transfer[3] ?? '');
    return {
      key: withPrefix(pix ? 'PIX' : 'TRANSFERENCIA', name),
      kind,
      ...(name !== '' ? { counterparty: name } : {}),
      ...(docKind ? { docKind } : {}),
      ...inst,
    };
  }

  const m = merchantKey(folded, false);
  const key = m.key === '' ? EMPTY_DESCRIPTION_KEY : m.key;
  for (const c of CONSTANT_KINDS) {
    if (c.re.test(key)) return { key: c.key, kind: c.kind, ...inst };
  }
  if (!m.platform) {
    for (const r of RESERVE_PATTERNS) {
      if (r.re.test(key)) return { key, kind: r.kind, ...inst };
    }
  }
  return { key, kind: 'generic', ...(m.platform ? { platform: m.platform } : {}), ...inst };
}
