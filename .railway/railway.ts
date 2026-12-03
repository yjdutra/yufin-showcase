// Infraestrutura do YuFin no Railway (IaC; substitui o railway.json, deprecado em 2026-12-01).
// Aplicar: `railway config plan` e depois `railway config apply` (na raiz, com `railway link`).
// Variáveis: os valores vivem só no Railway; aqui ficam como preserve() para o apply nunca
// apagá-las nem sobrescrevê-las. Segredos são gravados por `pnpm prod:setup`.
import { defineRailway, github, preserve, project, service } from 'railway/iac';

// Este repositório gerencia só os próprios recursos (o Postgres foi criado pelo painel/CLI).
export const partial = 'yufin';

const VARIABLES = [
  'APP_DB_PASSWORD',
  'DATABASE_URL',
  'LOG_LEVEL',
  'MCP_TOKEN_SHA256',
  'MCP_TOKEN_SHA256_AGENTE',
  'MCP_TOKEN_SHA256_CLAUDE',
  'MIGRATION_DATABASE_URL',
  'PLUGGY_CLIENT_ID',
  'PLUGGY_CLIENT_SECRET',
  'PLUGGY_ITEM_ID',
  'PORT',
  'PUBLIC_ORIGIN',
  'TRUST_PROXY_HOPS',
  'WEB_PASSWORD_HASH',
] as const;

export default defineRailway(() => {
  const yufin = service('yufin', {
    // checkSuites: só faz deploy depois do CI verde no GitHub ("Wait for CI").
    source: github('yjdutra/YuFin', { branch: 'main', checkSuites: true }),
    preDeploy: 'node apps/api/src/db/migrate.ts',
    healthcheck: '/api/health',
    healthcheckTimeout: 120,
    variables: Object.fromEntries(VARIABLES.map((name) => [name, preserve()])),
  });
  return project('yu-fin', { resources: [yufin] });
});
