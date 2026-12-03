// `pnpm pluggy:spike [itemId]`: baixa os dados do MeuPluggy, grava o JSON cru em
// docs/extratos/pluggy/ (fora do git) e compara com os extratos locais em docs/extratos.
// Imprime SÓ agregados: nada de descrição, nome ou valor individual.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseStatement } from '../packages/domain/src/index.ts';
import {
  authenticate,
  get,
  getAll,
  getAllByCursor,
  PluggyError,
  ROOT,
  readEnvFile,
} from './pluggy-lib.mjs';

const FROM = '2026-06-01';
const TO = new Date().toISOString().slice(0, 10);
const EXTRATOS = `${ROOT}docs/extratos`;
const OUT = `${EXTRATOS}/pluggy`;

const brl = (c) => `${c < 0 ? '-' : ''}R$ ${(Math.abs(c) / 100).toFixed(2).replace('.', ',')}`;
const cents = (n) => Math.round(Number(n) * 100);
const month = (d) => String(d).slice(0, 7);
const dayShift = (d, n) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const save = (name, data) => writeFileSync(`${OUT}/${name}.json`, JSON.stringify(data, null, 2));

/** Todos os arquivos com a extensão sob `dir` (recursivo). */
function walk(dir, ext, acc = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) {
      if (p !== OUT) walk(p, ext, acc);
    } else if (n.toLowerCase().endsWith(ext)) acc.push(p);
  }
  return acc;
}

/** Lançamentos dos extratos locais (CSV; o OFX/PDF do mesmo período seria dupla contagem). */
function loadLocal() {
  const out = { checking: [], card: [] };
  for (const f of walk(EXTRATOS, '.csv')) {
    const fileName = f.split('/').pop();
    try {
      const st = parseStatement({ content: readFileSync(f, 'utf8'), fileName });
      const list = st.entity === 'checking' ? out.checking : out.card;
      for (const e of st.entries) list.push({ date: String(e.date), cents: e.amountCents });
    } catch {
      console.warn('  (arquivo local ignorado: formato não reconhecido)');
    }
  }
  return out;
}

/** Valor com sinal do domínio (positivo = entra): o `type` do Pluggy manda, não o sinal do amount. */
const signed = (t) => (t.type === 'DEBIT' ? -1 : 1) * Math.abs(cents(t.amount));

/** Casamento guloso 1:1 por (data, valor) e, nos restos, por (data±1, valor). */
function match(pl, fl) {
  const idx = new Map();
  fl.forEach((e, i) => {
    const k = `${e.date}|${e.cents}`;
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push(i);
  });
  const usedF = new Set();
  const res = pl.map(() => 0); // 0 sem par, 1 exato, 2 ±1
  const take = (p, date, level) => {
    const l = idx.get(`${date}|${p.cents}`);
    while (l?.length) {
      const i = l.shift();
      if (!usedF.has(i)) {
        usedF.add(i);
        return true;
      }
    }
    return false;
  };
  pl.forEach((p, i) => {
    if (take(p, p.date, 1)) res[i] = 1;
  });
  pl.forEach((p, i) => {
    if (res[i]) return;
    if (take(p, dayShift(p.date, -1), 2) || take(p, dayShift(p.date, 1), 2)) res[i] = 2;
  });
  return { res, usedF };
}

function report(title, pl, fl) {
  console.log(`\n== ${title} ==`);
  const { res, usedF } = match(pl, fl);
  const months = [
    ...new Set([...pl.map((e) => month(e.date)), ...fl.map((e) => month(e.date))]),
  ].sort();
  console.log(
    'mês     | Pluggy n / soma      | arquivo n / soma     | =data+valor | =±1 dia | só Pluggy | só arquivo',
  );
  for (const m of months) {
    const p = pl.map((e, i) => ({ ...e, r: res[i] })).filter((e) => month(e.date) === m);
    const f = fl.map((e, i) => ({ ...e, u: usedF.has(i) })).filter((e) => month(e.date) === m);
    const sum = (a) => a.reduce((s, e) => s + e.cents, 0);
    console.log(
      `${m} | ${String(p.length).padStart(4)} ${brl(sum(p)).padStart(15)} | ${String(f.length).padStart(4)} ${brl(sum(f)).padStart(15)} | ${String(p.filter((e) => e.r === 1).length).padStart(11)} | ${String(p.filter((e) => e.r === 2).length).padStart(7)} | ${String(p.filter((e) => e.r === 0).length).padStart(9)} | ${String(f.filter((e) => !e.u).length).padStart(10)}`,
    );
  }
  console.log(
    `total: Pluggy ${pl.length}, arquivo ${fl.length}, casam exato ${res.filter((r) => r === 1).length}, casam ±1 dia ${res.filter((r) => r === 2).length}, só Pluggy ${res.filter((r) => r === 0).length}, só arquivo ${fl.length - usedF.size}`,
  );
}

async function main() {
  const env = readEnvFile();
  if (!env?.PLUGGY_CLIENT_ID || !env.PLUGGY_CLIENT_SECRET) {
    console.error('✘ Falta o .env.pluggy. Rode `pnpm pluggy:setup` primeiro.');
    process.exit(1);
  }
  const itemId = process.argv[2] ?? env.PLUGGY_ITEM_ID;
  if (!itemId) {
    console.error('✘ Sem item ID. Rode `pnpm pluggy:setup` ou `pnpm pluggy:spike <itemId>`.');
    process.exit(1);
  }
  mkdirSync(OUT, { recursive: true });
  const apiKey = await authenticate(env.PLUGGY_CLIENT_ID, env.PLUGGY_CLIENT_SECRET);

  const item = await get(apiKey, `/items/${itemId}`);
  save('item', item);
  console.log(
    `Item: status ${item.status ?? '?'}, última atualização ${String(item.lastUpdatedAt ?? 'n/d').slice(0, 10)}, conector ${item.connector?.name ?? '?'}`,
  );

  const accounts = await getAll(apiKey, '/accounts', { itemId });
  save('accounts', accounts);
  const bank = accounts.filter((a) => a.type === 'BANK');
  const credit = accounts.filter((a) => a.type === 'CREDIT');
  console.log(
    `Contas: ${accounts.length} (corrente/BANK ${bank.length}, cartão/CREDIT ${credit.length})`,
  );
  for (const a of accounts) {
    console.log(
      `  ${a.type}/${a.subtype ?? '?'}: saldo presente: ${a.balance == null ? 'não' : 'sim'}${a.type === 'CREDIT' ? `, limite presente: ${a.creditData?.creditLimit == null ? 'não' : 'sim'}` : ''}`,
    );
  }

  const txs = { BANK: [], CREDIT: [] };
  const bills = [];
  for (const a of accounts) {
    const list = await getAllByCursor(apiKey, '/v2/transactions', {
      accountId: a.id,
      dateFrom: FROM,
      dateTo: TO,
    });
    save(`transactions-${a.id}`, list);
    txs[a.type]?.push(...list);
    if (a.type === 'CREDIT') {
      try {
        bills.push(...(await getAll(apiKey, '/bills', { accountId: a.id })));
      } catch (e) {
        if (!(e instanceof PluggyError)) throw e;
        console.warn('  (faturas indisponíveis para um cartão)');
      }
    }
  }
  save('bills', bills);

  let investments = [];
  try {
    investments = await getAll(apiKey, '/investments', { itemId });
  } catch (e) {
    if (!(e instanceof PluggyError)) throw e;
    console.warn('  (investimentos indisponíveis neste item)');
  }
  save('investments', investments);
  console.log(`JSON cru gravado em docs/extratos/pluggy/ (período ${FROM} a ${TO}).`);

  const local = loadLocal();
  // No cartão, a data do CSV do Nubank é a `billPostDate` (a `date` do Pluggy vem ~1 dia depois).
  const norm = (list) =>
    list.map((t) => ({
      date: String(t.creditCardMetadata?.billPostDate ?? t.date).slice(0, 10),
      cents: signed(t),
    }));
  const inRange = (e) => e.date >= FROM && e.date <= TO;
  report('Conta corrente', norm(txs.BANK), local.checking.filter(inRange));
  report('Cartão de crédito', norm(txs.CREDIT), local.card.filter(inRange));

  // Pix no crédito / limite convertido: contagem por categoria do Pluggy (nomes genéricos).
  const sus = txs.CREDIT.filter((t) =>
    /pix|transfer|limite|saque|cash/i.test(
      `${t.category ?? ''} ${t.categoryId ?? ''} ${t.description ?? ''} ${t.paymentData ? 'pd' : ''}`,
    ),
  );
  const byCat = {};
  for (const t of sus)
    byCat[t.category ?? '(sem categoria)'] = (byCat[t.category ?? '(sem categoria)'] ?? 0) + 1;
  console.log(`\n== Pix no crédito / limite convertido (heurística no cartão) ==`);
  console.log(`lançamentos suspeitos: ${sus.length} de ${txs.CREDIT.length}`);
  for (const [c, n] of Object.entries(byCat).sort((a, b) => b[1] - a[1]))
    console.log(`  ${c}: ${n}`);
  const types = {};
  for (const t of txs.CREDIT) types[t.type] = (types[t.type] ?? 0) + 1;
  console.log(
    `tipos no cartão: ${
      Object.entries(types)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ') || 'nenhum'
    }`,
  );
  console.log(
    `com paymentData (transferência) no cartão: ${txs.CREDIT.filter((t) => t.paymentData).length}`,
  );

  // Faturas.
  console.log('\n== Faturas do cartão ==');
  console.log(
    `faturas: ${bills.length}; com total: ${bills.filter((b) => b.totalAmount != null).length}; com vencimento: ${bills.filter((b) => b.dueDate).length}; com fechamento: ${bills.filter((b) => b.billClosingDate).length}`,
  );

  // Caixinhas.
  console.log('\n== Investimentos (Caixinha) ==');
  const invTypes = {};
  for (const i of investments)
    invTypes[`${i.type ?? '?'}/${i.subtype ?? '?'}`] =
      (invTypes[`${i.type ?? '?'}/${i.subtype ?? '?'}`] ?? 0) + 1;
  const dates = investments
    .map((i) => String(i.date ?? '').slice(0, 10))
    .filter(Boolean)
    .sort();
  console.log(
    `investimentos: ${investments.length}; saldo presente: ${investments.some((i) => i.balance != null) ? 'sim' : 'não'}; data mais recente: ${dates.at(-1) ?? 'n/d'}`,
  );
  for (const [k, v] of Object.entries(invTypes)) console.log(`  ${k}: ${v}`);
}

main().catch((e) => {
  console.error(
    `✘ ${e instanceof PluggyError ? e.message : `Falha inesperada (${e?.name ?? 'erro'}).`}`,
  );
  process.exit(1);
});
