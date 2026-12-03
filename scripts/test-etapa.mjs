// Testes da etapa: só o que mudou desde a ref de início (argv[2] → ETAPA_REF → journal mais recente).
//
// Seleção (risco 4 da Etapa 01, conferido pelo QA): `turbo --filter=...[ref]` compara a ref com a
// working tree, então enxerga arquivos modificados e novos ainda não commitados. O `...` inclui os
// dependentes (mudar domain testa api; mudar api testa web, que declara @yufin/api como
// devDependency por causa do e2e). Mudança só na raiz não pertence a pacote nenhum: por isso
// `turbo.json` lista em `globalDependencies` as configs que afetam todos (tsconfig.base, vitest,
// pnpm-workspace). Outras mudanças de raiz (biome.json, scripts/) são cobertas pelo `pnpm check`.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

function refFromJournal() {
  const dir = join(root, '.claude/squad/journal');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => /^etapa-.*\.md$/.test(f))
    .sort();
  const latest = files.at(-1);
  if (!latest) return null;
  const m = readFileSync(join(dir, latest), 'utf8').match(/Ref git de início:\s*([0-9a-f]{7,40})/i);
  return m?.[1] ?? null;
}

const ref = process.argv[2] || process.env.ETAPA_REF || refFromJournal();
if (!ref) {
  console.error(
    'Ref não encontrada: passe argv[2], ETAPA_REF ou "Ref git de início: <hash>" no journal.',
  );
  process.exit(2);
}

const started = performance.now();
const timings = [];
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

function run(label, cmd, args) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const t0 = performance.now();
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  timings.push(`${label}: ${seconds(performance.now() - t0)}`);
  if (r.status !== 0) {
    report(`FALHOU em "${label}"`);
    process.exit(r.status ?? 1);
  }
}

function report(result) {
  console.log(
    `\ntest:etapa ${result} · ${timings.join(' · ')} · total ${seconds(performance.now() - started)}`,
  );
}

console.log(`Ref da etapa: ${ref}`);
run('check', 'pnpm', ['check']);
run('testes', 'pnpm', ['exec', 'turbo', 'run', 'test', 'test:e2e', `--filter=...[${ref}]`]);
report('OK');
