// `pnpm demo`: sobe o YuFin completo com dados 100% fictícios, para conhecer o app sem conta real.
//
// - Banco PGlite próprio em `.data/demo` (nunca o `.data/dev`); `--reset` recria do zero.
// - Ambiente limpo: não lê `.env`, sem Pluggy, sem MCP, sem Postgres.
// - Extratos gerados aqui, no formato do Nubank (CSV da conta e CSV das faturas), para os últimos
//   meses até hoje, e importados pela própria API (mesmo caminho do Claude via MCP).
// - Login com a senha `demo` (só local; o hash é gerado a cada boot e não vai a lugar nenhum).
//
// Uso: pnpm demo [--reset] [--port 3100] [--no-build]
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../apps/api/src/auth/password.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = resolve(ROOT, '.data/demo');
const PASSWORD = 'demo';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const portArg = args.indexOf('--port');
const PORT = Number(portArg >= 0 ? args[portArg + 1] : (process.env.DEMO_PORT ?? 3100));
const BASE = `http://127.0.0.1:${PORT}`;

async function main() {
  if (flag('--reset')) rmSync(DATA_DIR, { recursive: true, force: true });
  const fresh = !existsSync(DATA_DIR);

  if (!flag('--no-build')) {
    const build = spawnSync('pnpm', ['--filter', '@yufin/web', 'build'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (build.status !== 0) process.exit(build.status ?? 1);
  }

  const passwordHash = await hashPassword(PASSWORD, {
    memoryKiB: 19_456,
    passes: 2,
    parallelism: 1,
  });

  const api = spawn(process.execPath, ['apps/api/src/main.ts'], {
    cwd: ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      PGLITE_DIR: DATA_DIR,
      WEB_DIST: 'apps/web/dist',
      WEB_PASSWORD_HASH: passwordHash,
      LOG_LEVEL: 'warn',
    },
  });
  const stop = () => api.kill('SIGINT');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let seedFailed = false;
  api.once('exit', (code) => {
    // Seed incompleto não deve sobreviver ao próximo `pnpm demo`.
    if (seedFailed) rmSync(DATA_DIR, { recursive: true, force: true });
    process.exit(seedFailed ? 1 : (code ?? 0));
  });

  try {
    await waitForHealth();
    if (fresh) await seed();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    seedFailed = fresh;
    stop();
    return;
  }

  console.log(`
  YuFin (demo, dados fictícios) em ${BASE}
  Senha: ${PASSWORD}
  Ctrl+C para parar. \`pnpm demo --reset\` recria os dados.
`);
}

// ---------------------------------------------------------------------------------------------

async function waitForHealth() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('demo: a API não respondeu em 60 s.');
}

async function seed() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { origin: BASE, 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  if (!login.ok) throw new Error(`demo: login falhou (${login.status})`);
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

  const call = async (method, path, body) => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        origin: BASE,
        cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`demo: ${method} ${path} → ${res.status} ${await res.text()}`);
    return res.json();
  };

  // Categorias do sistema pela chave "grupo.subcategoria".
  const { items: categories } = await call('GET', '/api/categories');
  const cat = (key) => {
    const found = categories.find((c) => c.key === key);
    if (!found) throw new Error(`demo: categoria ${key} não encontrada`);
    return found.id;
  };

  // Regras antes das importações: os lançamentos já chegam categorizados.
  for (const [pattern, key, sign = null] of RULES) {
    await call('POST', '/api/category-rules', {
      categoryId: cat(key),
      matchType: 'contains',
      pattern,
      sign,
    });
  }

  const data = generate(new Date());
  for (const file of [...data.cardFiles, data.accountFile]) {
    await call('POST', '/api/imports', file);
  }

  const month = data.currentMonth;
  for (const [path, reais] of BUDGETS) {
    await call('POST', '/api/budgets', {
      target: { type: 'category', categoryId: cat(path) },
      amountCents: reais * 100,
      fromMonth: data.firstMonth,
    });
  }

  const { items: accounts } = await call('GET', '/api/accounts');
  const checking = accounts.find((a) => a.kind === 'checking');
  if (checking) await call('POST', `/api/accounts/${checking.id}/balance`, { cents: 348_015 });
  const savings = accounts.find((a) => a.kind === 'savings');
  if (savings) {
    await call('PUT', '/api/savings-goals', {
      accountId: savings.id,
      name: 'Reserva de emergência',
      targetCents: 1_200_000,
      milestones: [
        { cents: 150_000, label: 'Um mês de contas básicas' },
        { cents: 400_000, label: 'Três meses de contas básicas' },
        { cents: 1_200_000, label: 'Reserva completa' },
      ],
    });
    await call('POST', `/api/accounts/${savings.id}/balance`, { cents: 231_450 });
  }
  console.log(`demo: dados fictícios carregados (${data.firstMonth} a ${month}).`);
}

// ---------------------------------------------------------------------------------------------
// Gerador determinístico de extratos fictícios (formato Nubank). Nenhum nome, valor ou empresa real.

const RULES = [
  ['Mercado Bom Preço', 'alimentacao.mercado'],
  ['Hortifruti Folha Verde', 'alimentacao.mercado'],
  ['Padaria Pão Dourado', 'alimentacao.padaria_lanches'],
  ['Cantina da Praça', 'alimentacao.restaurantes'],
  ['Entrega Rápida', 'alimentacao.delivery'],
  ['Vai de Carro', 'transporte.aplicativo'],
  ['Posto Estrada Azul', 'transporte.combustivel'],
  ['Farmácia Saúde Já', 'saude.farmacia'],
  ['Academia Movimento', 'saude.academia'],
  ['Tela Plus', 'contas.streaming'],
  ['Som Sem Fim', 'contas.streaming'],
  ['Operadora Conecta', 'contas.celular'],
  ['Casa & Cia Móveis', 'compras.casa'],
  ['Loja Online Tudo Aqui', 'compras.diversos'],
  ['Livraria Página Um', 'educacao.livros'],
  ['Cine Estrela', 'lazer.passeios'],
  ['IMOBILIARIA EXEMPLO', 'moradia.aluguel', 'negative'],
  ['ENERGIA EXEMPLO', 'moradia.energia', 'negative'],
  ['NET FIBRA EXEMPLO', 'moradia.internet', 'negative'],
  ['EMPRESA EXEMPLO', 'receitas.salario', 'positive'],
  ['Crédito em conta', 'receitas.cashback', 'positive'],
];

const BUDGETS = [
  ['alimentacao.mercado', 900],
  ['alimentacao.restaurantes', 350],
  ['alimentacao.delivery', 250],
  ['transporte.aplicativo', 220],
  ['compras.diversos', 300],
  ['contas.streaming', 70],
];

/** PRNG mulberry32: mesma data → mesmos extratos (importar de novo não duplica). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function uuid(key) {
  const h = createHash('sha256').update(`yufin-demo:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const brl = (cents) => {
  const sign = cents < 0 ? '- ' : '';
  const abs = Math.abs(cents);
  const int = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `"${sign}${int},${pad(abs % 100)}"`;
};
const dot = (cents) => (cents / 100).toFixed(2);
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addMonths = (y, m, n) => {
  const t = y * 12 + (m - 1) + n;
  return [Math.floor(t / 12), (t % 12) + 1];
};

function generate(now) {
  // Hoje em São Paulo (UTC−3, sem horário de verão).
  const sp = new Date(now.getTime() - 3 * 3600_000);
  const [ty, tm, td] = [sp.getUTCFullYear(), sp.getUTCMonth() + 1, sp.getUTCDate()];
  const months = [-4, -3, -2, -1, 0].map((n) => addMonths(ty, tm, n));
  const until = (y, m) => (y === ty && m === tm ? td : daysIn(y, m));

  const account = [];
  const cardFiles = [];
  let previousInvoice = 0;

  months.forEach(([y, m], idx) => {
    const r = rng(y * 100 + m);
    const last = until(y, m);
    const lines = [];
    const card = (day, title, cents) => {
      if (day <= last) lines.push([iso(y, m, day), title, cents]);
    };
    const between = (lo, hi) => Math.round(lo + r() * (hi - lo));

    // Pagamento da fatura anterior (vence dia 08): sai da conta e entra no cartão.
    if (previousInvoice > 0 && last >= 8) {
      card(8, 'Pagamento recebido', -previousInvoice);
      account.push([iso(y, m, 8), -previousInvoice, 'Pagamento de fatura', `pay-${y}-${m}`]);
    }

    for (let d = 2; d <= 28; d += between(5, 8))
      card(d, 'Mercado Bom Preço', between(9_000, 26_000));
    for (let d = 4; d <= 28; d += 9) card(d, 'Hortifruti Folha Verde', between(2_500, 6_500));
    for (let d = 1; d <= 28; d += between(2, 4))
      card(d, 'Padaria Pão Dourado', between(900, 3_200));
    for (let d = 3; d <= 28; d += between(3, 6))
      card(d, 'Vai de Carro *Viagem', between(1_400, 4_200));
    for (let d = 5; d <= 28; d += between(5, 9))
      card(d, 'Entrega Rápida *Pedido', between(3_500, 8_900));
    card(between(9, 13), 'Cantina da Praça', between(6_000, 14_000));
    card(between(20, 26), 'Cantina da Praça', between(6_000, 14_000));
    card(between(12, 18), 'Posto Estrada Azul', between(15_000, 24_000));
    card(between(6, 22), 'Farmácia Saúde Já', between(2_500, 9_000));
    card(10, 'Academia Movimento', 11_990);
    card(12, 'Tela Plus', 3_990);
    card(15, 'Som Sem Fim', 2_190);
    card(18, 'Operadora Conecta', 5_499);
    card(between(14, 24), 'Loja Online Tudo Aqui', between(4_000, 19_000));
    if (r() > 0.4) card(between(5, 25), 'Livraria Página Um', between(3_900, 8_900));
    if (r() > 0.3) card(between(15, 28), 'Cine Estrela', between(4_000, 7_000));
    if (idx >= 1) card(6, `Casa & Cia Móveis - Parcela ${idx}/6`, 21_650);
    if (idx === 2) {
      card(16, 'Loja Online Tudo Aqui', 8_990);
      card(17, 'Estorno de "Loja Online Tudo Aqui"', -8_990);
    }

    const total = lines.reduce((s, l) => s + (l[1] === 'Pagamento recebido' ? 0 : l[2]), 0);
    const [dy, dm] = addMonths(y, m, 1);
    cardFiles.push({
      fileName: `Nubank_${iso(dy, dm, 8)}.csv`,
      content: [
        'date,title,amount',
        ...lines.map(([d, t, c]) => `${d},"${t.replaceAll('"', '""')}",${brl(c)}`),
      ].join('\n'),
    });
    previousInvoice = total;

    // Conta: salário, aluguel e contas por Pix, cashback, Caixinha.
    const acc = (day, cents, desc, key) => {
      if (day <= last) account.push([iso(y, m, day), cents, desc, `${key}-${y}-${m}`]);
    };
    acc(
      5,
      620_000,
      'Transferência recebida pelo Pix - EMPRESA EXEMPLO LTDA - 00.000.000/0001-00 - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 0000-0',
      'salary',
    );
    acc(
      6,
      -165_000,
      'Transferência enviada pelo Pix - IMOBILIARIA EXEMPLO LTDA - 00.000.000/0002-00 - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 0000-1',
      'rent',
    );
    acc(
      12,
      -between(11_000, 17_000),
      'Pagamento de boleto efetuado - ENERGIA EXEMPLO S.A.',
      'energy',
    );
    acc(15, -9_990, 'Pagamento de boleto efetuado - NET FIBRA EXEMPLO', 'internet');
    acc(10, between(800, 2_400), 'Crédito em conta', 'cashback');
    acc(20, -40_000, 'Aplicação RDB', 'savings');
  });

  account.sort((a, b) => a[0].localeCompare(b[0]));
  const accountCsv = [
    'Data,Valor,Identificador,Descrição',
    ...account.map(([d, c, desc, key]) => {
      const [y, m, day] = d.split('-');
      return `${day}/${m}/${y},${dot(c)},${uuid(key)},${desc}`;
    }),
  ].join('\n');

  const [fy, fm] = months[0];
  const [ly, lm] = months.at(-1);
  return {
    firstMonth: `${fy}-${pad(fm)}`,
    currentMonth: `${ly}-${pad(lm)}`,
    cardFiles,
    accountFile: { fileName: 'NU_00000000_DEMO.csv', content: accountCsv },
  };
}

await main();
