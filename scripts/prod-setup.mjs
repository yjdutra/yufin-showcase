// `pnpm prod:setup [senha|banco|mcp|mcp-agente|pluggy|dominio]`: configura os segredos de produção.
//
// Tudo vai direto para o Railway (serviço yufin) e para o Claude Code; nada é impresso.
// - senha: pede a senha do login web e grava WEB_PASSWORD_HASH (via `pnpm auth:setup --railway`).
// - banco: gera APP_DB_PASSWORD (senha do papel yufin_app; o preDeploy aplica a nova).
// - mcp:   gera o token do MCP do Claude Code, grava o hash e registra o servidor `yufin`
//          (produção) no escopo de usuário do Claude Code.
// - mcp-agente <arquivo>: gera um segundo token, para um agente fora do Claude Code (ex.: o
//          consultor financeiro no OpenBot). Grava o hash e escreve `{ url, token }` no arquivo
//          (permissão 600); quem configura o agente lê dali e apaga o arquivo.
//          Os dois tokens valem juntos: MCP_TOKEN_SHA256 = hash do Claude Code + hash do agente,
//          cada um guardado também em MCP_TOKEN_SHA256_CLAUDE / MCP_TOKEN_SHA256_AGENTE, para que
//          trocar um não derrube o outro. Na auditoria, o ator é `claude-code#<8 hex do hash>`.
// - pluggy: lê `.env.pluggy` (gravado por `pnpm pluggy:setup`) e grava PLUGGY_CLIENT_ID,
//          PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_ID; só a última dispara o redeploy.
// - dominio: troca o domínio gerado pelo Railway por um aleatório (`yufin-<12 hex>`), grava
//          PUBLIC_ORIGIN, redeploya e re-registra o MCP com a nova URL (token novo). O endereço
//          real nunca fica no repositório: a URL pública vem sempre de PUBLIC_ORIGIN no Railway.
// Sem argumento, faz senha, banco e mcp (`pluggy` e `dominio` são sempre pedidos à parte;
// o primeiro só depois de `pnpm pluggy:setup`). Rodar de novo troca os segredos (derruba sessões web / token antigo).
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { readEnvFile } from './pluggy-lib.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const SERVICE = 'yufin';
const STEPS = ['senha', 'banco', 'mcp'];
const ALL_STEPS = [...STEPS, 'mcp-agente', 'pluggy', 'dominio'];
/** Clientes do MCP com token próprio (variável do Railway com o hash de cada um). */
const MCP_CLIENTS = { claude: 'MCP_TOKEN_SHA256_CLAUDE', agente: 'MCP_TOKEN_SHA256_AGENTE' };

const arg = process.argv[2];
if (arg !== undefined && !ALL_STEPS.includes(arg)) {
  console.error(`Uso: pnpm prod:setup [${ALL_STEPS.join('|')}]`);
  process.exit(1);
}
const agentOut = process.argv[3];
if (arg === 'mcp-agente' && !agentOut) {
  console.error('Uso: pnpm prod:setup mcp-agente <arquivo de saída>');
  process.exit(1);
}
const steps = arg === undefined ? STEPS : [arg];

function fail(message) {
  console.error(`✘ ${message}`);
  process.exit(1);
}

/** Grava uma variável no Railway lendo o valor do stdin (nunca vai para argumento ou tela). */
function setRailwayVar(name, value, { deploy = false } = {}) {
  const r = spawnSync(
    'railway',
    [
      'variable',
      'set',
      name,
      '--stdin',
      '--service',
      SERVICE,
      ...(deploy ? [] : ['--skip-deploys']),
    ],
    {
      cwd: ROOT,
      input: value,
      stdio: ['pipe', 'ignore', 'pipe'],
      encoding: 'utf8',
    },
  );
  if (r.error) fail(`railway CLI não encontrada (${r.error.message}).`);
  if (r.status !== 0) fail(`railway recusou ${name}: ${r.stderr.trim()}`);
}

/**
 * Roda a CLI do Railway e devolve o stdout só em memória (nada vai ao terminal: a listagem de
 * variáveis contém segredos, como a senha do Postgres).
 */
function railwayJson(args) {
  const r = spawnSync('railway', args, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  });
  if (r.error) fail(`railway CLI não encontrada (${r.error.message}).`);
  if (r.status !== 0) fail(`\`railway ${args.slice(0, 2).join(' ')}\` falhou.`);
  return r.stdout;
}

/** Variáveis do serviço, só em memória (a listagem contém segredos). */
function railwayVars() {
  try {
    return JSON.parse(railwayJson(['variable', 'list', '--service', SERVICE, '--json']));
  } catch {
    return {};
  }
}

/** Lê só PUBLIC_ORIGIN do serviço (sem barra final); o resto da listagem é descartado. */
function readPublicOrigin() {
  const value = railwayVars().PUBLIC_ORIGIN;
  if (typeof value !== 'string' || !/^https:\/\/[^/\s]+$/.test(value.replace(/\/$/, ''))) {
    fail(
      'PUBLIC_ORIGIN não encontrada no serviço yufin do Railway (rode `pnpm prod:setup dominio`).',
    );
  }
  return value.replace(/\/$/, '');
}

/**
 * Gera um token novo para um cliente do MCP e grava o hash dele, mantendo o do outro cliente.
 * Antes da divisão em dois clientes, o hash único de MCP_TOKEN_SHA256 era o do Claude Code.
 */
function newMcpToken(client, { deploy = false } = {}) {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token, 'utf8').digest('hex');
  const vars = railwayVars();
  const hashes = {
    claude:
      vars[MCP_CLIENTS.claude] ?? (vars[MCP_CLIENTS.agente] ? undefined : vars.MCP_TOKEN_SHA256),
    agente: vars[MCP_CLIENTS.agente],
    [client]: hash,
  };
  setRailwayVar(MCP_CLIENTS[client], hash);
  const combined = [hashes.claude, hashes.agente]
    .filter((h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))
    .join(',');
  setRailwayVar('MCP_TOKEN_SHA256', combined, { deploy });
  return token;
}

/** Gera token novo do Claude Code, grava o hash no Railway e registra o MCP `yufin`. */
function registerMcp(origin, { deploy = false } = {}) {
  const token = newMcpToken('claude', { deploy });
  claude(['mcp', 'remove', 'yufin', '--scope', 'user']);
  const config = JSON.stringify({
    type: 'http',
    url: `${origin}/mcp`,
    headers: { Authorization: `Bearer ${token}` },
  });
  const r = claude(['mcp', 'add-json', '--scope', 'user', 'yufin', config]);
  if (r.error) fail(`claude CLI não encontrada (${r.error.message}).`);
  if (r.status !== 0) fail(`claude mcp add-json falhou: ${r.stderr.trim()}`);
}

function claude(args) {
  return spawnSync('claude', args, {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'pipe'],
    encoding: 'utf8',
  });
}

const login = spawnSync('railway', ['whoami'], { cwd: ROOT, stdio: 'ignore' });
if (login.status !== 0) fail('Railway CLI sem login. Rode `railway login` e tente de novo.');

console.log('\nYuFin: configurando produção\n');

if (steps.includes('senha')) {
  console.log('1) Senha do site (é a que você vai digitar para entrar no YuFin).');
  const r = spawnSync('pnpm', ['auth:setup', '--railway'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) fail('a senha não foi gravada.');
}

if (steps.includes('banco')) {
  setRailwayVar('APP_DB_PASSWORD', randomBytes(32).toString('hex'));
  console.log('✔ Senha interna do banco gravada no Railway (APP_DB_PASSWORD).');
}

if (steps.includes('mcp')) {
  registerMcp(readPublicOrigin());
  console.log('✔ Token do MCP gravado no Railway e no Claude Code (servidor "yufin").');
}

if (steps.includes('mcp-agente')) {
  const origin = readPublicOrigin();
  const token = newMcpToken('agente', { deploy: true });
  writeFileSync(agentOut, `${JSON.stringify({ url: `${origin}/mcp`, token })}\n`, { mode: 0o600 });
  console.log(`✔ Token do agente gravado no Railway; URL e token em ${agentOut} (apague depois).`);
}

if (steps.includes('pluggy')) {
  const env = readEnvFile();
  if (env === null) fail('rode `pnpm pluggy:setup` antes.');
  const names = ['PLUGGY_CLIENT_ID', 'PLUGGY_CLIENT_SECRET', 'PLUGGY_ITEM_ID'];
  if (names.some((n) => !env[n]))
    fail('`.env.pluggy` incompleto: rode `pnpm pluggy:setup` de novo.');
  names.forEach((n, i) => {
    setRailwayVar(n, env[n], { deploy: i === names.length - 1 });
  });
  console.log('✔ Chave do Pluggy gravada no Railway; o deploy reinicia sozinho.');
}

if (steps.includes('dominio')) {
  const label = `yufin-${randomBytes(6).toString('hex')}`;
  // Domínio atual: o único host *.up.railway.app que a listagem do serviço devolve.
  const current = /[a-z0-9-]+\.up\.railway\.app/.exec(
    railwayJson(['domain', 'list', '--service', SERVICE, '--json']),
  )?.[0];
  if (!current) fail('domínio Railway do serviço yufin não encontrado.');
  setRailwayVar('PUBLIC_ORIGIN', `https://${label}.up.railway.app`);
  // Último passo no Railway; o deploy que a gravação do token dispara leva o PUBLIC_ORIGIN novo.
  const r = spawnSync(
    'railway',
    ['domain', 'update', current, '--domain', label, '--service', SERVICE],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' },
  );
  if (r.error) fail(`railway CLI não encontrada (${r.error.message}).`);
  if (r.status !== 0) fail(`railway não renomeou o domínio: ${r.stderr.trim()}`);
  registerMcp(`https://${label}.up.railway.app`, { deploy: true });
  console.log(`✔ Novo endereço do dashboard: https://${label}.up.railway.app`);
  console.log('✔ MCP "yufin" re-registrado. Reinicie o Claude Code.');
}

console.log('\nPronto. Volte ao Claude Code e diga "pronto".\n');
