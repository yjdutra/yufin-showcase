---
name: fechar-etapa
description: Fecha uma etapa do YuFin — gate de testes (QA), revisão de segurança, correções, curadoria de memória e commit. Use quando o Yuri disser "fechar etapa N", "terminamos a etapa" ou invocar /fechar-etapa.
argument-hint: <número da etapa>
disable-model-invocation: true
---

# Fechar etapa $ARGUMENTS

Você é o orquestrador. `NN` = número da etapa com dois dígitos. Ref de início: a registrada no topo de `.claude/squad/journal/etapa-NN.md`.

## 1. Gates (em paralelo, uma única mensagem)

- **`qa`**: "Feche a etapa NN. Ref de início: <hash>. Plano: docs/etapas/etapa-NN.md." Ele roda `pnpm test:etapa`, escreve os testes de fechamento que faltam e devolve relatório (verde/vermelho + falhas).
- **`cybersecurity`**: "Revise o diff da etapa NN desde <hash>. Plano: docs/etapas/etapa-NN.md." Devolve achados classificados.
- **`ui-ux`** (somente se a etapa criou ou alterou telas): "Revise visualmente as telas da etapa NN contra docs/ux/." Devolve desvios por severidade.

## 2. Correções

- Achados de segurança **críticos/altos** e testes vermelhos: delegue a correção ao agente dono do código (backend/frontend/mcp/devops).
- Depois das correções, rode de novo só os testes (`pnpm test:etapa`). Reverificação do `cybersecurity` só se houve achado crítico.
- Achados médios e baixos: backlog em `docs/seguranca/modelo-de-ameacas.md` e "Dívidas" de `docs/etapas/etapa-NN.md`; não bloqueiam.
- Se algo não fechar em 2 rodadas, pare e pergunte ao Yuri.

## 3. Curadoria (sempre por último, uma vez)

Chame o **`curador`**: "Etapa NN concluída. Journal: .claude/squad/journal/etapa-NN.md. Ref de início: <hash>." Ele atualiza as memórias e registra o fechamento no journal.

## 4. Registro

1. Em `docs/etapas/etapa-NN.md`: marque status **concluída**, data, resumo do que foi entregue, dívidas.
2. Em `docs/etapas/README.md`: marque a etapa como concluída.
3. Commit único da etapa: `etapa NN: <título>` com corpo listando entregas. Não faça push sem o Yuri pedir.
4. Resuma para o Yuri: entregue, testes, segurança, o que entrou na memória, próxima etapa.
