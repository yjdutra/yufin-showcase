import {
  addMonths,
  type CivilDate,
  civilDate,
  civilDateAt,
  diffDays,
  isCivilDate,
  SAO_PAULO,
  toParts,
} from '../civil-date.ts';
import { foldText, normalizeDescription } from '../import/normalize.ts';
import type { Installment, ParseWarning, StatementEntity } from '../import/types.ts';
import { type InvoiceCycleConfig, invoiceCycleFor } from '../invoice-cycle.ts';
import { type Cents, cents, sumCents } from '../money.ts';

/**
 * Sincronização com o Pluggy (MeuPluggy / Open Finance), parte pura (etapa 05, ADR 0017).
 *
 * O Pluggy entrega os lançamentos do Nubank num formato próprio. Aqui eles viram linhas no
 * **mesmo padrão dos arquivos do Nubank** (CSV/OFX), para que o resto do pipeline
 * (`classifyNubankLine`, `merchantKey`, regras de categoria, reconciliação) funcione sem saber
 * de onde a linha veio. Padrões confirmados com os dados reais do Yuri (jun–set/2026); exemplos
 * nos testes são fictícios.
 *
 * Texto vindo do Pluggy é **dado não confiável**: só é recortado e remontado, nunca interpretado
 * como instrução.
 */

// --- formato de entrada (só os campos usados) ---------------------------------------------

export interface PluggyDocumentLike {
  readonly type?: string | null;
  readonly value?: string | null;
}

export interface PluggyPartyLike {
  readonly name?: string | null;
  readonly documentNumber?: PluggyDocumentLike | null;
  /** Código do banco (COMPE), ex.: `"260"` = Nu Pagamentos. */
  readonly routingNumber?: string | null;
  /** ISPB do banco, ex.: `"18236120"` = Nu Pagamentos. */
  readonly routingNumberISPB?: string | null;
}

export interface PluggyCreditCardMetadataLike {
  readonly billId?: string | null;
  /** Data em que a linha entra na fatura (`YYYY-MM-DD`). É a data da linha no CSV do Nubank. */
  readonly billPostDate?: string | null;
  readonly installmentNumber?: number | null;
  readonly totalInstallments?: number | null;
}

/** Subconjunto de `Transaction` do Pluggy (`/v2/transactions`) usado pelo mapeamento. */
export interface PluggyTransactionLike {
  readonly id: string;
  /** Instante ISO 8601. Conta: horário real (UTC). Cartão: meia-noite de São Paulo. */
  readonly date: string;
  readonly description?: string | null;
  /** Conta: `"<tipo>|<nome>"` (ex.: `"Transferência enviada|FULANO"`). Cartão: igual a `description`. */
  readonly descriptionRaw?: string | null;
  /** Valor decimal. O sinal varia por produto (conta: débito < 0; cartão: compra > 0); usamos `type`. */
  readonly amount: number;
  /** Valor em BRL quando `currencyCode` não é BRL (compra internacional). */
  readonly amountInAccountCurrency?: number | null;
  readonly currencyCode?: string | null;
  /** `DEBIT` (sai da conta / aumenta a fatura) ou `CREDIT`. */
  readonly type: string;
  /** `POSTED` ou `PENDING`. */
  readonly status?: string | null;
  /** PIX, TRANSFERENCIA_MESMA_INSTITUICAO, OUTROS, RESGATE_APLIC_FINANCEIRA, PAGAMENTO, TARIFA… */
  readonly operationType?: string | null;
  /** Categoria do Pluggy (em inglês). Só informativa. */
  readonly category?: string | null;
  readonly paymentData?: {
    readonly payer?: PluggyPartyLike | null;
    readonly receiver?: PluggyPartyLike | null;
    readonly paymentMethod?: string | null;
  } | null;
  readonly creditCardMetadata?: PluggyCreditCardMetadataLike | null;
}

// --- saída ---------------------------------------------------------------------------------

/**
 * Lançamento pronto para o pipeline, compatível com `RawEntry` (sem `index`/`line`, que são do
 * arquivo). Sinal do domínio: positivo = entra dinheiro na entidade.
 */
export interface PluggyEntry {
  /** Cartão: `billPostDate`. Conta: `date` no fuso de São Paulo. */
  readonly date: CivilDate;
  readonly amountCents: Cents;
  /** Descrição no padrão Nubank (com sufixo de parcela, como no CSV). Dado não confiável. */
  readonly description: string;
  /** `id` do Pluggy (estável entre sincronizações). Vai para `transactions.external_id`. */
  readonly externalId: string;
  readonly installment?: Installment;
  /** Categoria do Pluggy, como `RawEntry.sourceCategory` (dado não confiável, só informativo). */
  readonly sourceCategory?: string;
  /** Cartão: fatura fechada a que a linha pertence (`null` = fatura aberta). Conta: `null`. */
  readonly billId: string | null;
  /** `status = PENDING` (compra ainda não confirmada; pode mudar de valor ou sumir). */
  readonly pending: boolean;
}

/** Regra de reescrita aplicada (para relatório e para o Claude explicar). */
export type PluggyDescriptionRule =
  // conta
  | 'pix_sent'
  | 'pix_received'
  | 'transfer_sent'
  | 'transfer_received'
  | 'pix_credit_deposit'
  | 'invoice_payment'
  | 'account_credit'
  | 'cashback_as_account_credit'
  | 'reserve'
  // cartão
  | 'card_payment'
  | 'pix_credit'
  | 'credit_limit_conversion'
  | 'invoice_installment'
  | 'iof'
  | 'refund'
  | 'purchase'
  // os dois
  | 'unchanged';

export interface PluggyMapResult {
  readonly entry: PluggyEntry;
  readonly rule: PluggyDescriptionRule;
  readonly warnings: readonly ParseWarning[];
}

export type PluggyWarningCode =
  | 'UNKNOWN_DESCRIPTION'
  | 'MISSING_COUNTERPARTY'
  | 'UNKNOWN_TYPE'
  | 'FOREIGN_CURRENCY'
  | 'AMOUNT_PRECISION'
  | 'MISSING_BILL_POST_DATE'
  | 'BAD_INSTALLMENT'
  | 'IOF_UNLINKED'
  | 'REFUND_UNLINKED'
  | 'BILL_DUE_SHIFT'
  | 'UNKNOWN_BILL';

const warn = (code: PluggyWarningCode, message: string): ParseWarning => ({ code, message });

// --- valor ---------------------------------------------------------------------------------

/**
 * Valor decimal do Pluggy (número JSON) → centavos **absolutos**, sem aritmética de ponto
 * flutuante: lê a representação decimal mais curta do número (`String(n)`), que é exata para
 * valores com até 2 casas. Mais de 2 casas → arredonda meio-para-cima na 3ª casa e marca
 * `exact = false`.
 */
export function pluggyAmountToCents(amount: number): { cents: Cents; exact: boolean } {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new RangeError(`Valor do Pluggy inválido: ${String(amount)}`);
  }
  const abs = Math.abs(amount);
  if (abs >= 1e15) throw new RangeError(`Valor do Pluggy fora da faixa: ${String(amount)}`);
  let s = String(abs);
  if (/e/i.test(s)) s = abs.toFixed(20).replace(/0+$/, '');
  const m = /^(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) throw new RangeError(`Valor do Pluggy inválido: ${String(amount)}`);
  const frac = m[2] ?? '';
  let value = Number(m[1]) * 100 + Number(frac.slice(0, 2).padEnd(2, '0'));
  const rest = frac.slice(2);
  const exact = /^0*$/.test(rest);
  if (!exact && Number(rest.charAt(0)) >= 5) value += 1;
  return { cents: cents(value), exact };
}

// --- datas ---------------------------------------------------------------------------------

const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const UTC_MIDNIGHT_RE = /^(\d{4}-\d{2}-\d{2})T00:00(?::00(?:\.0+)?)?Z$/;

/**
 * Data civil de um campo de data do Pluggy.
 *
 * - `YYYY-MM-DD` → a própria data.
 * - Meia-noite UTC exata (`…T00:00:00.000Z`) → a parte da data. É como o Pluggy grava campos que
 *   são só data (vencimento e fechamento das faturas); convertê-la para São Paulo voltaria um dia.
 * - Outro instante → data civil em America/Sao_Paulo (lançamentos da conta: 23:30 de São Paulo
 *   chega como 02:30Z do dia seguinte).
 */
export function pluggyCivilDate(value: string): CivilDate {
  if (isCivilDate(value)) return value;
  const midnight = UTC_MIDNIGHT_RE.exec(value);
  if (midnight && isCivilDate(midnight[1])) return midnight[1];
  if (typeof value !== 'string' || !ISO_INSTANT_RE.test(value)) {
    throw new RangeError(`Data do Pluggy inválida: ${String(value)}`);
  }
  return civilDateAt(new Date(value), SAO_PAULO);
}

// --- descrição: conta corrente -------------------------------------------------------------

const ACCOUNT_TRANSFER_RE = /^TRANSFERENCIA (ENVIADA|RECEBIDA)( PELO PIX)?$/;
const PIX_CREDIT_DEPOSIT_RE = /^VALOR ADICIONADO NA CONTA POR CARTAO DE CREDITO\b/;
const RESGATE_DE_RE = /^RESGATE DE\b/;

/** Mesmo formato do extrato do Nubank: CPF mascarado (`•••.456.789-••`), CNPJ completo. */
export function formatNubankDocument(doc: PluggyDocumentLike | null | undefined): string | null {
  const digits = (doc?.value ?? '').replace(/\D/g, '');
  const type = (doc?.type ?? '').toUpperCase();
  if (digits.length === 11 && type !== 'CNPJ') {
    return `•••.${digits.slice(3, 6)}.${digits.slice(6, 9)}-••`;
  }
  if (digits.length === 14 && type !== 'CPF') {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  return null;
}

/** Nome de contraparte sem caracteres que quebram o padrão `<tipo> - <nome> - <doc>`. */
function cleanName(name: string): string {
  return name
    .replace(/[|\r\n\t]+/g, ' ')
    .replace(/\s+-\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Códigos do Nu Pagamentos (COMPE 260, ISPB 18236120). */
const NUBANK_ROUTING = new Set(['260', '0260']);
const NUBANK_ISPB = '18236120';

function isNubank(party: PluggyPartyLike | null | undefined): boolean {
  const routing = (party?.routingNumber ?? '').trim();
  return NUBANK_ROUTING.has(routing) || (party?.routingNumberISPB ?? '').trim() === NUBANK_ISPB;
}

function splitRaw(tx: PluggyTransactionLike): { head: string; tail: string } {
  const raw = (tx.descriptionRaw ?? tx.description ?? '').replace(/\s+/g, ' ').trim();
  const bar = raw.indexOf('|');
  if (bar < 0) return { head: raw, tail: '' };
  return { head: raw.slice(0, bar).trim(), tail: raw.slice(bar + 1).trim() };
}

function mapAccountDescription(
  tx: PluggyTransactionLike,
  warnings: ParseWarning[],
): { description: string; rule: PluggyDescriptionRule } {
  const { head, tail } = splitRaw(tx);
  const h = foldText(head);
  const op = (tx.operationType ?? '').toUpperCase();
  const isCredit = (tx.type ?? '').toUpperCase() === 'CREDIT';

  const transfer = ACCOUNT_TRANSFER_RE.exec(h);
  if (transfer) {
    const sent = transfer[1] === 'ENVIADA';
    const party = sent ? tx.paymentData?.receiver : tx.paymentData?.payer;
    // Recebida de outra conta Nubank: o CSV diz "Transferência Recebida - X" (sem "pelo Pix"),
    // mesmo quando o Pluggy marca PIX. Enviada para conta Nubank continua "pelo Pix".
    const pix =
      (transfer[2] !== undefined ||
        op === 'PIX' ||
        (tx.paymentData?.paymentMethod ?? '').toUpperCase() === 'PIX') &&
      (sent || !isNubank(party));
    const name = cleanName(tail !== '' ? tail : (party?.name ?? ''));
    const doc = formatNubankDocument(party?.documentNumber);
    const prefix = pix
      ? sent
        ? 'Transferência enviada pelo Pix'
        : 'Transferência recebida pelo Pix'
      : sent
        ? 'Transferência enviada'
        : 'Transferência Recebida';
    const rule: PluggyDescriptionRule = pix
      ? sent
        ? 'pix_sent'
        : 'pix_received'
      : sent
        ? 'transfer_sent'
        : 'transfer_received';
    if (name === '') {
      warnings.push(warn('MISSING_COUNTERPARTY', 'Transferência sem nome da contraparte.'));
      return { description: prefix, rule };
    }
    return { description: [prefix, name, ...(doc ? [doc] : [])].join(' - '), rule };
  }
  if (PIX_CREDIT_DEPOSIT_RE.test(h)) {
    const base = 'Valor adicionado na conta por cartão de crédito';
    return {
      description: tail !== '' ? `${base} - ${cleanName(tail)}` : base,
      rule: 'pix_credit_deposit',
    };
  }
  if (h === 'PAGAMENTO DE FATURA')
    return { description: 'Pagamento de fatura', rule: 'invoice_payment' };
  if (h === 'CREDITO EM CONTA') return { description: 'Crédito em conta', rule: 'account_credit' };

  const normalizedHead = normalizeDescription(head);
  if (normalizedHead.kind.startsWith('reserve_')) {
    return { description: head, rule: 'reserve' };
  }
  // "Resgate de Cashback" e afins (OUTROS, entrada): no CSV do Nubank é "Crédito em conta".
  if (op === 'OUTROS' && isCredit && RESGATE_DE_RE.test(h)) {
    return { description: 'Crédito em conta', rule: 'cashback_as_account_credit' };
  }
  const description = tail !== '' ? `${head} - ${cleanName(tail)}` : head;
  warnings.push(
    warn(
      'UNKNOWN_DESCRIPTION',
      `Padrão de descrição da conta sem regra (operação ${op || 'sem tipo'}); mantida como veio.`,
    ),
  );
  return { description: description === '' ? 'Sem descrição' : description, rule: 'unchanged' };
}

// --- descrição: cartão ---------------------------------------------------------------------

/** Marca de parcela no fim do título do Pluggy: "X 3/10", "X - 3/10", "X - Parcela 3/10". */
const TRAILING_INSTALLMENT_RE = /\s*(?:-\s*)?(?:parcela\s+)?\d{1,2}\s*\/\s*\d{1,2}$/i;

const LIMIT_CONVERSION_TITLE = 'Limite convertido em saldo na sua conta do Nubank';
const IOF_GENERIC_REF = 'compra internacional';
const REFUND_GENERIC_REF = 'compra';

function mapCardDescription(
  tx: PluggyTransactionLike,
  base: string,
  warnings: ParseWarning[],
): { title: string; rule: PluggyDescriptionRule; installmentStyle: 'parcela' | 'short' } {
  const op = (tx.operationType ?? '').toUpperCase();
  const f = foldText(base);
  const n = normalizeDescription(base);

  if (op === 'PAGAMENTO_FATURA' || n.kind === 'card_payment') {
    return { title: 'Pagamento recebido', rule: 'card_payment', installmentStyle: 'short' };
  }
  if (n.kind === 'credit_limit_conversion' || f.startsWith('LIMITE CONVERTIDO')) {
    return {
      title: LIMIT_CONVERSION_TITLE,
      rule: 'credit_limit_conversion',
      installmentStyle: 'short',
    };
  }
  if (n.kind === 'invoice_installment') {
    return { title: base, rule: 'invoice_installment', installmentStyle: 'short' };
  }
  if (n.kind === 'pix_credit')
    return { title: base, rule: 'pix_credit', installmentStyle: 'short' };
  if (n.kind === 'iof') return { title: base, rule: 'iof', installmentStyle: 'short' };
  if (n.kind === 'refund') return { title: base, rule: 'refund', installmentStyle: 'short' };

  if (op === 'OPERACOES_CREDITO_CONTRATADAS_CARTAO') {
    // Pix no crédito: o Pluggy traz só o nome do recebedor.
    return {
      title: `Pix no Crédito - ${cleanName(base)}`,
      rule: 'pix_credit',
      installmentStyle: 'short',
    };
  }
  if (op === 'TARIFA' && /^IOF\b/.test(f)) {
    // O Pluggy não diz de qual compra é o IOF; `mapPluggyTransactions` liga à compra internacional
    // do mesmo dia. Sozinha, a linha fica com referência genérica (continua encargo de IOF).
    warnings.push(warn('IOF_UNLINKED', 'IOF sem a compra internacional correspondente.'));
    return { title: `IOF de "${IOF_GENERIC_REF}"`, rule: 'iof', installmentStyle: 'short' };
  }
  if (op === 'ESTORNO') {
    warnings.push(warn('REFUND_UNLINKED', 'Estorno sem a compra correspondente.'));
    return {
      title: `Estorno de "${REFUND_GENERIC_REF}"`,
      rule: 'refund',
      installmentStyle: 'short',
    };
  }
  if (op !== '' && op !== 'PAGAMENTO') {
    warnings.push(
      warn('UNKNOWN_DESCRIPTION', `Operação do cartão sem regra (${op}); descrição mantida.`),
    );
    return { title: base, rule: 'unchanged', installmentStyle: 'parcela' };
  }
  return { title: base, rule: 'purchase', installmentStyle: 'parcela' };
}

function readInstallment(
  meta: PluggyCreditCardMetadataLike | null | undefined,
  warnings: ParseWarning[],
): Installment | undefined {
  const k = meta?.installmentNumber;
  const total = meta?.totalInstallments;
  if (k == null && total == null) return undefined;
  // Parcela única (1/1): o CSV do Nubank não põe sufixo em compra à vista [a confirmar].
  if (k === 1 && total === 1) return undefined;
  if (
    Number.isInteger(k) &&
    Number.isInteger(total) &&
    (k as number) >= 1 &&
    (k as number) <= (total as number) &&
    (total as number) <= 99
  ) {
    return { number: k as number, count: total as number };
  }
  warnings.push(warn('BAD_INSTALLMENT', `Parcela inválida: ${String(k)}/${String(total)}.`));
  return undefined;
}

// --- mapeamento ----------------------------------------------------------------------------

/**
 * Converte um lançamento do Pluggy em linha no padrão do Nubank.
 *
 * - **Data:** cartão = `creditCardMetadata.billPostDate` (a `date` do Pluggy vem até 1 dia
 *   depois); conta = `date` no fuso de São Paulo.
 * - **Valor:** pelo `type` (`DEBIT` negativo, `CREDIT` positivo), em módulo; compra
 *   internacional usa `amountInAccountCurrency` (BRL).
 * - **Parcela:** `installmentNumber`/`totalInstallments`; o sufixo vai para a descrição como no
 *   CSV (`" - Parcela k/N"` nas compras, `" - k/N"` em Pix no crédito, limite convertido e
 *   parcelamento de fatura).
 * - **Descrição:** reescrita para o padrão do Nubank (tabela em `regras-de-negocio.md`, §
 *   Sincronização Pluggy), para `classifyNubankLine` e `merchantKey` darem o mesmo resultado que a
 *   linha do CSV. Sem regra conhecida, mantém o texto e devolve o aviso `UNKNOWN_DESCRIPTION`.
 */
export function mapPluggyTransaction(
  tx: PluggyTransactionLike,
  accountKind: StatementEntity,
): PluggyMapResult {
  const warnings: ParseWarning[] = [];
  const type = (tx.type ?? '').toUpperCase();

  // valor
  const currency = (tx.currencyCode ?? 'BRL').toUpperCase();
  let source = tx.amount;
  if (currency !== 'BRL') {
    if (typeof tx.amountInAccountCurrency === 'number') source = tx.amountInAccountCurrency;
    else {
      warnings.push(
        warn('FOREIGN_CURRENCY', `Valor em ${currency} sem conversão para BRL; usado como veio.`),
      );
    }
  }
  const { cents: abs, exact } = pluggyAmountToCents(source);
  if (!exact) warnings.push(warn('AMOUNT_PRECISION', 'Valor com mais de 2 casas; arredondado.'));
  let sign: 1 | -1;
  if (type === 'DEBIT') sign = -1;
  else if (type === 'CREDIT') sign = 1;
  else {
    // Sem tipo: conta usa o sinal do valor; no cartão o Pluggy manda compra positiva.
    sign = accountKind === 'checking' ? (source < 0 ? -1 : 1) : source > 0 ? -1 : 1;
    warnings.push(
      warn('UNKNOWN_TYPE', `Tipo de lançamento desconhecido; sinal deduzido do valor.`),
    );
  }
  const amountCents = cents(sign * abs);

  // data
  const meta = tx.creditCardMetadata ?? null;
  let date: CivilDate;
  if (accountKind === 'credit_card') {
    const post = meta?.billPostDate ?? null;
    if (post !== null && isCivilDate(post)) date = post;
    else {
      warnings.push(
        warn('MISSING_BILL_POST_DATE', 'Linha do cartão sem billPostDate; usada a data.'),
      );
      date = pluggyCivilDate(tx.date);
    }
  } else {
    date = pluggyCivilDate(tx.date);
  }

  // descrição e parcela
  let description: string;
  let rule: PluggyDescriptionRule;
  let installment: Installment | undefined;
  if (accountKind === 'credit_card') {
    installment = readInstallment(meta, warnings);
    const rawTitle = (tx.description ?? tx.descriptionRaw ?? '').replace(/\s+/g, ' ').trim();
    const base = installment ? rawTitle.replace(TRAILING_INSTALLMENT_RE, '').trim() : rawTitle;
    const mapped = mapCardDescription(tx, base === '' ? 'Sem descrição' : base, warnings);
    rule = mapped.rule;
    description = installment
      ? `${mapped.title} - ${mapped.installmentStyle === 'parcela' ? 'Parcela ' : ''}${installment.number}/${installment.count}`
      : mapped.title;
  } else {
    const mapped = mapAccountDescription(tx, warnings);
    description = mapped.description;
    rule = mapped.rule;
  }

  const sourceCategory =
    typeof tx.category === 'string' && tx.category !== '' ? tx.category : undefined;
  return {
    entry: {
      date,
      amountCents,
      description,
      externalId: tx.id,
      ...(installment ? { installment } : {}),
      ...(sourceCategory ? { sourceCategory } : {}),
      billId: accountKind === 'credit_card' ? (meta?.billId ?? null) : null,
      pending: (tx.status ?? '').toUpperCase() === 'PENDING',
    },
    rule,
    warnings,
  };
}

/** Até quantos dias antes do estorno procurar a compra de mesmo valor. */
export const REFUND_LOOKBACK_DAYS = 365;

/**
 * Mapeia um lote (mesma conta) e liga as linhas que o Pluggy não referencia:
 *
 * - **IOF** (`TARIFA` "IOF de compra internacional"): vira `IOF de "X"`, com X a compra em moeda
 *   estrangeira do **mesmo dia** (`billPostDate`), quando há exatamente uma; senão fica com a
 *   referência genérica e o aviso `IOF_UNLINKED`.
 * - **Estorno** (`ESTORNO` "Estorno de compra"): vira `Estorno de "X"`, com X a compra de **mesmo
 *   valor** mais recente até a data do estorno (até `REFUND_LOOKBACK_DAYS`), quando é única nessa
 *   data; senão referência genérica e aviso `REFUND_UNLINKED`.
 *
 * O Pluggy não diz o nome de fantasia do estorno (`(…)` no CSV); a chave da entidade não usa.
 */
export function mapPluggyTransactions(
  txs: readonly PluggyTransactionLike[],
  accountKind: StatementEntity,
): PluggyMapResult[] {
  const results = txs.map((tx) => mapPluggyTransaction(tx, accountKind));
  if (accountKind !== 'credit_card') return results;

  const titleOf = (r: PluggyMapResult) => {
    const raw = r.entry.description;
    return r.entry.installment ? raw.replace(TRAILING_INSTALLMENT_RE, '').trim() : raw;
  };
  const foreign = results.filter(
    (_r, i) =>
      (txs[i]?.currencyCode ?? 'BRL').toUpperCase() !== 'BRL' && results[i]?.rule === 'purchase',
  );
  const purchases = results.filter((r) => r.rule === 'purchase' && r.entry.amountCents < 0);

  return results.map((r) => {
    if (r.rule === 'iof' && r.warnings.some((w) => w.code === 'IOF_UNLINKED')) {
      const same = foreign.filter((p) => p.entry.date === r.entry.date);
      if (same.length === 1 && same[0]) {
        return relink(r, `IOF de "${titleOf(same[0])}"`, 'IOF_UNLINKED');
      }
    }
    if (r.rule === 'refund' && r.warnings.some((w) => w.code === 'REFUND_UNLINKED')) {
      const candidates = purchases.filter((p) => {
        const d = diffDays(r.entry.date, p.entry.date);
        return p.entry.amountCents === -r.entry.amountCents && d >= 0 && d <= REFUND_LOOKBACK_DAYS;
      });
      const latest = candidates.reduce<CivilDate | null>(
        (acc, p) => (acc === null || p.entry.date > acc ? p.entry.date : acc),
        null,
      );
      const atLatest = candidates.filter((p) => p.entry.date === latest);
      if (atLatest.length === 1 && atLatest[0]) {
        return relink(r, `Estorno de "${titleOf(atLatest[0])}"`, 'REFUND_UNLINKED');
      }
    }
    return r;
  });
}

function relink(
  r: PluggyMapResult,
  description: string,
  solved: PluggyWarningCode,
): PluggyMapResult {
  return {
    ...r,
    entry: { ...r.entry, description },
    warnings: r.warnings.filter((w) => w.code !== solved),
  };
}

// --- fatura --------------------------------------------------------------------------------

export interface PluggyBillLike {
  readonly id: string;
  /** Vencimento real (pode cair 08, 09 ou 10 por dia útil). `YYYY-MM-DD` ou meia-noite UTC. */
  readonly dueDate: string;
  readonly closeDate?: string | null;
}

export interface PluggyInvoiceResult {
  /** Vencimento da fatura no YuFin (o nominal do ciclo, como no nome do CSV `Nubank_AAAA-MM-08.csv`). */
  readonly dueDate: CivilDate;
  /** `bill` = veio da fatura fechada; `open` = fatura aberta pelo ciclo do cartão. */
  readonly source: 'bill' | 'open';
  /** Vencimento real informado pelo Pluggy, quando veio de uma bill. */
  readonly billDueDate?: CivilDate;
  readonly warnings: readonly ParseWarning[];
}

/**
 * Vencimento nominal do ciclo mais próximo de um vencimento real. O banco adia o vencimento que
 * cai em fim de semana ou feriado (08 → 09 ou 10); o YuFin identifica a fatura pelo vencimento
 * nominal (`dueDay` do cartão), como o nome do arquivo CSV.
 */
export function nominalDueDate(actualDue: CivilDate, card: InvoiceCycleConfig): CivilDate {
  const { year, month } = toParts(actualDue);
  const sameMonth = civilDate(year, month, card.dueDay);
  let best = sameMonth;
  for (const k of [-1, 1]) {
    const candidate = addMonths(sameMonth, k);
    if (Math.abs(diffDays(actualDue, candidate)) < Math.abs(diffDays(actualDue, best))) {
      best = candidate;
    }
  }
  return best;
}

/** Diferença máxima (dias) entre o vencimento real e o nominal antes de avisar. */
export const BILL_DUE_SHIFT_MAX_DAYS = 5;

/**
 * Fatura (vencimento) de uma linha do cartão vinda do Pluggy.
 *
 * - Com `billId` de uma bill conhecida: vencimento nominal do ciclo mais próximo do vencimento
 *   real da bill (09 ou 10 viram 08). Deslocamento acima de `BILL_DUE_SHIFT_MAX_DAYS` dá aviso.
 * - Sem `billId` (fatura aberta) ou com `billId` desconhecido: `invoiceCycleFor(date)`, com `date`
 *   = `billPostDate`.
 */
export function invoiceForPluggyLine(
  line: { readonly billId: string | null; readonly date: CivilDate },
  bills: readonly PluggyBillLike[],
  card: InvoiceCycleConfig,
): PluggyInvoiceResult {
  const warnings: ParseWarning[] = [];
  if (line.billId !== null) {
    const bill = bills.find((b) => b.id === line.billId);
    if (bill) {
      const billDueDate = pluggyCivilDate(bill.dueDate);
      const dueDate = nominalDueDate(billDueDate, card);
      if (Math.abs(diffDays(billDueDate, dueDate)) > BILL_DUE_SHIFT_MAX_DAYS) {
        warnings.push(
          warn(
            'BILL_DUE_SHIFT',
            'Vencimento da fatura muito longe do dia de vencimento do cartão.',
          ),
        );
      }
      return { dueDate, source: 'bill', billDueDate, warnings };
    }
    warnings.push(warn('UNKNOWN_BILL', 'Fatura do Pluggy não encontrada; usada a fatura aberta.'));
  }
  return { dueDate: invoiceCycleFor(line.date, card).dueDate, source: 'open', warnings };
}

// --- Caixinha ------------------------------------------------------------------------------

export interface PluggyInvestmentLike {
  readonly balance?: number | null;
  /** `ACTIVE`, `PENDING`, `TOTAL_WITHDRAWAL`… */
  readonly status?: string | null;
  /** Emissor (texto livre do Pluggy). */
  readonly issuer?: string | null;
  /** CNPJ do emissor (com ou sem máscara). */
  readonly issuerCNPJ?: string | null;
}

/** Status de investimento que não conta no saldo (resgatado por inteiro). */
export const CLOSED_INVESTMENT_STATUSES: readonly string[] = ['TOTAL_WITHDRAWAL'];

/** Raiz do CNPJ da Nu Financeira, emissora das Caixinhas (dado público da empresa). */
export const CAIXINHA_ISSUER_CNPJ_ROOT = '30680829';
const CAIXINHA_ISSUER_NAME = /\bnu\s+financeira\b/i;

/**
 * A Caixinha do Nubank é um RDB/CDB **emitido pela Nu Financeira**. O Pluggy devolve também CDBs
 * de outros bancos comprados pela plataforma de investimentos do Nubank (mesmo `type`/`subtype`
 * `FIXED_INCOME`/`CDB`): esses não são Caixinha. Decide pelo CNPJ do emissor e, sem CNPJ, pelo
 * nome; sem nenhuma informação de emissor, conta como Caixinha (formato antigo).
 */
export function isCaixinhaInvestment(i: PluggyInvestmentLike): boolean {
  const cnpj = (i.issuerCNPJ ?? '').replace(/\D/g, '');
  if (cnpj.length > 0) return cnpj.startsWith(CAIXINHA_ISSUER_CNPJ_ROOT);
  const issuer = (i.issuer ?? '').trim();
  if (issuer.length > 0) return CAIXINHA_ISSUER_NAME.test(issuer);
  return true;
}

/**
 * Saldo da Caixinha = soma de `balance` dos investimentos que são Caixinha
 * (`isCaixinhaInvestment`) e não foram resgatados por inteiro (`ACTIVE`, `PENDING` ou sem status
 * contam; `TOTAL_WITHDRAWAL` não conta). Saldo ausente conta zero; mais de 2 casas → meio-para-cima
 * nos centavos. CDB de outro emissor não é Caixinha e fica fora da soma.
 */
export function caixinhaBalance(investments: readonly PluggyInvestmentLike[]): Cents {
  return sumCents(
    investments
      .filter((i) => !CLOSED_INVESTMENT_STATUSES.includes((i.status ?? '').toUpperCase()))
      .filter(isCaixinhaInvestment)
      .map((i) => {
        const b = i.balance ?? 0;
        const { cents: abs } = pluggyAmountToCents(b);
        return cents(b < 0 ? -abs : abs);
      }),
  );
}
