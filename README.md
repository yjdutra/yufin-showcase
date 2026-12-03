<h1 align="center">YuFin</h1>

<p align="center">
  <strong>Finanças pessoais operadas por um agente de IA, com um painel que responde "quanto ainda posso gastar este mês?"</strong>
</p>

<p align="center">
  TypeScript ponta a ponta · servidor MCP próprio · domínio puro e testado · um único processo em produção
</p>

<p align="center">
  <a href="https://github.com/yjdutra/yufin-showcase/actions/workflows/ci.yml"><img src="https://github.com/yjdutra/yufin-showcase/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/TypeScript-ponta%20a%20ponta-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/MCP-servidor%20pr%C3%B3prio-6E56CF" alt="MCP">
  <img src="https://img.shields.io/badge/testes-1.500%2B-2E7D32" alt="Testes">
</p>

<p align="center">
  <img src="docs/assets/screenshots/overview-desktop.png" alt="Visão geral no desktop, com dados fictícios" width="74%">
  &nbsp;
  <img src="docs/assets/screenshots/overview-mobile-dark.png" alt="Visão geral no celular, tema escuro, com dados fictícios" width="22%">
</p>

<p align="center"><sub>Todas as capturas usam dados fictícios gerados por <code>pnpm demo</code>.</sub></p>

---

## O que é

O YuFin é o app que eu uso para cuidar do meu dinheiro. Eu mando os extratos e faturas do banco, um agente (Claude, via MCP) importa, concilia e organiza tudo, e um painel web mostra para onde o dinheiro foi, como estão as metas do mês e quanto ainda dá para gastar em cada categoria.

É um app de **um único usuário**, em produção para uso diário. Este repositório é a vitrine pública do projeto: uma cópia do código que roda em produção, publicada sem o histórico de desenvolvimento. Os dados nunca estiveram aqui.

## Por que existe

Planilhas e apps de banco mostram o passado. Eu queria outra coisa:

- **Conversar com as minhas finanças.** "Importa a fatura de novembro", "por que o mercado estourou?", "põe teto de R$ 300 em delivery a partir de janeiro". O agente faz, e tudo o que ele faz pode ser desfeito.
- **Saber o que ainda cabe no mês**, separando parcelas de compras antigas (que já comem o teto no dia 1) do que é gasto novo.
- **Ver custos escondidos**, como juros e IOF de Pix no crédito e parcelamentos, num lugar só.

## Arquitetura

```mermaid
flowchart LR
  agent["Claude<br/>(cliente MCP)"] -- "Bearer token" --> mcp
  browser["Navegador / PWA"] -- "cookie de sessão" --> api

  subgraph svc["Um único serviço"]
    direction LR
    mcp["/mcp<br/>servidor MCP<br/>(stateless)"] -- "cliente tipado<br/>(inject em processo)" --> api["/api<br/>Fastify + Zod"]
    spa["/*<br/>SPA React"]
    api --> domain["domain<br/>regras financeiras<br/>TS puro, sem I/O"]
  end

  api --> db[("Postgres<br/>rede privada")]
  api -. "sincronização diária" .-> of["Agregador<br/>Open Finance"]
```

| Pacote | Responsabilidade |
|---|---|
| [`packages/domain`](packages/domain) | TypeScript puro, sem I/O: dinheiro em centavos, datas civis, ciclos de fatura, rateio de parcelas, parsers de extrato (CSV e OFX), normalização de estabelecimentos, conciliação, relatórios |
| [`packages/contracts`](packages/contracts) | Cada endpoint declarado uma vez (`defineEndpoint` + Zod) e um cliente tipado com dois transportes: `fetch` (web) e `inject` (em processo, usado pelo MCP) |
| [`packages/mcp`](packages/mcp) | Servidor MCP com 45 tools e um prompt; toda tool passa pelo mesmo cliente tipado e pela mesma validação da API |
| [`apps/api`](apps/api) | Fastify 5 + Drizzle. Monta `/api`, `/mcp` e a SPA num processo só. Postgres em produção, PGlite (Postgres em WASM) em dev e testes |
| [`apps/web`](apps/web) | React 19, Vite, TanStack Router e Query, Tailwind 4, shadcn/ui, Recharts. Desktop e celular como alvos de primeira classe |

As decisões estão registradas em [ADRs](docs/arquitetura/adr/) e o mapa completo em [docs/arquitetura/visao-geral.md](docs/arquitetura/visao-geral.md).

## Destaques técnicos

**Um MCP próprio, não um wrapper.** O `/mcp` é Streamable HTTP stateless, autenticado por Bearer (o servidor guarda só o SHA-256 do token, comparado em tempo constante, com rotação sem downtime). Cada tool chama a API pelo cliente tipado via `app.inject`, com um "caller" interno que só existe em requisições injetadas: o canal (`web`, `mcp`, `system`) vem da credencial, nunca de um header que o cliente possa forjar. Uma regra de negócio, uma validação, uma trilha de auditoria, venha a chamada do navegador ou do agente.

**Domínio separado e sem I/O.** As regras que importam (centavos inteiros, nunca float; datas civis em `America/Sao_Paulo`; estratégia de ciclo de fatura configurável por cartão; pagamento de fatura modelado como transferência, sem dupla contagem; rateio de parcelas pelo maior resto) vivem em `packages/domain`, testadas com propriedades (fast-check) além de exemplos.

**Importação idempotente e conciliada.** Importar o mesmo mês de novo, ou o mesmo dado em outro formato, não duplica nada. A sincronização diária pelo Open Finance "adota" as linhas que já vieram por arquivo em vez de criar cópias, sempre em modo aditivo.

**Tudo é auditado e reversível.** Triggers do Postgres gravam um `audit_log` de toda mutação; soft delete e um `undo_operation` genérico (com dry run) desfazem qualquer lote, seja da web, da API ou do agente.

**Texto de extrato é dado, nunca instrução.** Nome de estabelecimento e descrição de Pix chegam ao agente marcados como não confiáveis: a fronteira contra prompt injection foi desenhada desde o início.

**Testes em todas as camadas.** Vitest e fast-check no domínio; API testada contra PGlite real (migrations, triggers e papéis inclusos); MCP testado com cliente MCP em memória; Playwright contra o build de produção, com a CSP real, em 390×844 e 1280×800.

**Feito por um squad de agentes.** O desenvolvimento foi orquestrado no Claude Code com subagentes especializados (arquiteto, backend, frontend, MCP, finanças, UI/UX, QA, segurança, DevOps, curador de memória), em etapas planejadas, com testes e revisão de segurança no fechamento de cada uma. Veja [`.claude/`](.claude/) e os [planos de etapa](docs/etapas/).

## Capturas

| Metas do mês | Faturas | Lançamentos |
|---|---|---|
| ![Plano com metas do mês, dados fictícios](docs/assets/screenshots/plan-desktop.png) | ![Fatura com composição e lançamentos, dados fictícios](docs/assets/screenshots/invoices-desktop.png) | ![Lista de lançamentos categorizados, dados fictícios](docs/assets/screenshots/transactions-desktop.png) |

## Rodar localmente, com dados de exemplo

Requer Node 24 (veja `.nvmrc`) e pnpm via corepack.

```bash
corepack enable
pnpm install
pnpm demo
```

O `pnpm demo` gera alguns meses de extratos **fictícios** (conta e cartão), sobe o app completo num banco local separado (`.data/demo`) e importa tudo pela própria API, o mesmo caminho que o agente usa. Abra <http://127.0.0.1:3100> e entre com a senha `demo`. `pnpm demo --reset` recria os dados.

Outros comandos:

| Comando | O que faz |
|---|---|
| `pnpm dev` | API em `127.0.0.1:3000` + Vite com hot reload |
| `pnpm check` | Biome (lint e formatação), varredura de segredos e typecheck |
| `pnpm test:full` | Todos os testes: unitários, integração e end-to-end |
| `pnpm mcp:token` | Gera um token para conectar um cliente MCP ao `/mcp` |

O guia completo de desenvolvimento está em [docs/operacao/dev-local.md](docs/operacao/dev-local.md).

## Segurança

O app em produção é privado: só eu entro. Publicar o código não muda isso, porque o controle de acesso depende de segredos que nunca passaram pelo repositório.

- Login web só com senha (hash Argon2id), cookie de sessão `__Host-`, verificação de origem contra CSRF e limite de tentativas por IP com espera progressiva.
- `/mcp` exige Bearer; o servidor guarda só o hash. Lista de hosts e origens aceitos contra DNS rebinding.
- CSP estrita e HSTS; banco acessível só pela rede privada; o app conecta com um papel de privilégio mínimo (sem DDL, sem `TRUNCATE`).
- CI com gitleaks no histórico completo e regras próprias (URLs de Postgres, tokens Bearer, hashes Argon2, hosts de deploy).
- Extratos reais nunca entram no git; testes, docs e capturas usam apenas dados fictícios.

Modelo de ameaças: [docs/seguranca/modelo-de-ameacas.md](docs/seguranca/modelo-de-ameacas.md).

## Stack

TypeScript · Node 24 · pnpm + Turborepo · Biome · Zod 4 · Fastify 5 · Drizzle ORM · Postgres / PGlite · MCP TypeScript SDK · React 19 · TanStack Router e Query · Tailwind CSS 4 · shadcn/ui · Recharts · Vitest · fast-check · Playwright · Docker · Railway · GitHub Actions

## Documentação

A documentação do projeto está em português.

- Narrativa e regras de negócio: [docs/produto/](docs/produto/)
- Plano de construção e roadmap: [docs/plano-de-construcao.md](docs/plano-de-construcao.md)
- Arquitetura e ADRs: [docs/arquitetura/](docs/arquitetura/)
- UX e design system: [docs/ux/](docs/ux/)
- Processo com o squad de agentes: [docs/processo/fluxo-squad.md](docs/processo/fluxo-squad.md)

## Licença

Copyright © 2026 yjdutra. Todos os direitos reservados. O código está publicado para leitura e referência de portfólio; veja [LICENSE](LICENSE).
