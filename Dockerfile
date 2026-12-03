# syntax=docker/dockerfile:1
# YuFin: serviço único (API + /mcp + SPA). Node 24 roda o TypeScript direto (type stripping).
ARG NODE_IMAGE=node:24.21.0-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6

FROM ${NODE_IMAGE} AS base
ENV CI=true
RUN corepack enable
WORKDIR /app

# Manifests: camada estável, só invalida quando dependências mudam.
FROM base AS manifests
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/mcp/package.json packages/mcp/package.json

FROM manifests AS deps-prod
RUN pnpm install --frozen-lockfile --prod --filter "@yufin/api..."

FROM manifests AS web-build
RUN pnpm install --frozen-lockfile --filter "@yufin/web..."
COPY . .
RUN pnpm --filter @yufin/web build

FROM base AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    WEB_DIST=apps/web/dist
# COPY preserva symlinks: apps/api/node_modules/@yufin/* -> /app/packages/*
COPY --from=deps-prod /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps-prod /app/node_modules ./node_modules
COPY --from=deps-prod /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps-prod /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=deps-prod /app/packages/mcp/node_modules ./packages/mcp/node_modules
COPY apps/api/package.json apps/api/package.json
COPY apps/api/src apps/api/src
COPY apps/api/drizzle apps/api/drizzle
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/contracts/src packages/contracts/src
COPY packages/domain/package.json packages/domain/package.json
COPY packages/domain/src packages/domain/src
COPY packages/mcp/package.json packages/mcp/package.json
COPY packages/mcp/src packages/mcp/src
COPY --from=web-build /app/apps/web/dist apps/web/dist
USER node
EXPOSE 3000
CMD ["node", "apps/api/src/main.ts"]
