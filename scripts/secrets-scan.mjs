// Varredura de segredos (gitleaks). Local: opcional, a menos que GITLEAKS_REQUIRED=1.
import { spawnSync } from 'node:child_process';

const required = process.env.GITLEAKS_REQUIRED === '1';
const probe = spawnSync('gitleaks', ['version'], { stdio: 'ignore' });

if (probe.error || probe.status !== 0) {
  if (required) {
    console.error('secrets-scan: gitleaks não encontrado e GITLEAKS_REQUIRED=1.');
    process.exit(1);
  }
  console.warn('secrets-scan: gitleaks não instalado; varredura de segredos ignorada.');
  process.exit(0);
}

// Autoteste das regras custom: amostras falsas detectadas e placeholders livres.
const selftest = spawnSync('bash', ['scripts/gitleaks-selftest.sh'], { stdio: 'inherit' });
if (selftest.status !== 0) process.exit(selftest.status ?? 1);

const run = spawnSync('gitleaks', ['git', '--pre-commit', '--redact', '--no-banner'], {
  stdio: 'inherit',
});
process.exit(run.status ?? 1);
