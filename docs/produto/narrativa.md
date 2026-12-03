Narrativa de Projeto: Plataforma de Gestão Financeira Pessoal & Automação Inteligente (Nubank + MCP)

## 1. Contexto e Objetivo Principal

O objetivo central deste projeto é o desenvolvimento de uma plataforma de gestão financeira pessoal e *dashboard* interativa completamente personalizada, projetada sob medida para atender às dinâmicas específicas das minhas finanças.

Minha vida financeira está concentrada quase em sua totalidade na ecologia do **Nubank** (Conta Corrente e Cartão de Crédito). O produto ataca um ciclo comum: usar o cartão de crédito para cobrir despesas essenciais, pagar juros por isso e ver a fatura do mês seguinte crescer sobre a renda. O objetivo é retomar o controle do orçamento com visibilidade e um plano.

A aplicação deve nascer com o propósito de ser mais do que um simples visualizador de despesas: ela precisa ser um **motor estratégico financeiro** capaz de analisar meus padrões de consumo, projetar cenários e oferecer soluções práticas para me tirar da dependência do crédito, transicionando meu fluxo de caixa para operação via débito/saldo em conta corrente.

---

## 2. Regras de Negócio e Dinâmica Financeira (Nubank)

Para que o sistema calcule os saldos, limites e projeções de forma impecável, as seguintes regras operacionais do Nubank e de exportação de dados devem ser estritamente integradas ao ecossistema:

* **Compatibilidade com Extratos Nubank:** O sistema deve possuir leitor e renderizador nativo compatível com o padrão de exportação de dados/planilhas do Nubank (extratos em `.csv` ou `.ofx` de conta corrente e faturas de cartão de crédito).
* **Ciclo de Fatura:** A fatura do meu cartão de crédito principal fecha impreterivelmente no **dia 30 de cada mês**, iniciando um novo ciclo de faturas no **dia 01**. Todas as transações devem ser agrupadas e classificadas respeitando rigorosamente essa janela de corte temporal.
* **Transferências e Liquidação do Cartão:** O pagamento da fatura do cartão de crédito é realizado diretamente com o saldo disponível na conta corrente. O sistema deve tratar essa movimentação como uma transferência entre entidades (Saída/Débito na *Conta Corrente* e Entrada/Crédito na entidade *Cartão de Crédito*), evitando duplicidades de despesas na consolidação do saldo total e calculando os valores residuais corretamente.

---

## 3. Módulos e Features do Sistema

### 3.1. Gestão de Entidades Financeiras

* **Conta Corrente:** Controle de saldo em tempo real, registros de entradas (salário/receitas), saídas automáticas (PIX, pagamentos) e rendimentos.
* **Cartão de Crédito:** Suporte a múltiplos cartões, embora o foco inicial e uso diário seja concentrado no cartão principal. Deve calcular limites disponíveis, valor acumulado na fatura atual, parcelamentos futuros e histórico de faturas anteriores.

### 3.2. Classificação, Gastos Fixos e Budgets

* **Categorização e Tags:** Acompanhamento e classificação inteligente de despesas por categoria e subcategoria.
* **Orçamentos (Budgets):** Definição de limites de gastos por categoria, emitindo alertas visuais de teto de gastos antes do fechamento do mês.
* **Mapeamento de Gastos Fixos:** Identificação e isolamento de contas recorrentes (aluguel, assinaturas, contas de consumo) com histórico comparativo de longo prazo, permitindo visualizar a evolução e o impacto do custo fixo sobre a renda total ao longo dos meses/anos.

### 3.3. Inteligência Financeira e Estratégia de Transição

* **Auditoria de Juros e Custos Desnecessários:** Identificação precisa do montante gasto em juros e taxas resultantes do uso do crédito em despesas que deveriam ser pagas à vista ou no débito.
* **Plano de Saída do Crédito:** Algoritmos/Visões estratégicas no *dashboard* voltados para traçar um plano de quitação gradual de faturas acumuladas, readequação de fluxo de caixa e acúmulo de reserva para absorver gastos fixos no débito, interrompendo o ciclo de dependência da fatura do mês seguinte.

---

## 4. Arquitetura de Software e Requisitos Técnicos

O projeto será desenvolvido como uma aplicação de usuário único (*Single User*), com foco total na minha experiência individual de uso diário, combinando interface gráfica e acesso programmatico via IA.

### 4.1. Componentes do Ecossistema

1. **API Backend:** Servidor central e endpoints REST/gRPC encarregados da regra de negócio, armazenamento persistente, cálculos de saldos e orquestração dos dados.
2. **Dashboard Web Frontend:** Interface rica, responsiva (*Mobile-First* / Responsividade Mobile completa) para acompanhamento de dados através de gráficos, tabelas e relatórios visuais otimizados para uso no celular e no desktop.
3. **Servidor MCP (Model Context Protocol):** Interface desenvolvida em paralelo com a API/Dashboard. O servidor MCP permitirá que o agente de inteligência artificial (Claude Code) se conecte diretamente à aplicação para ler, criar, modificar, categorizar e consultar os dados financeiros via linguagem natural.

### 4.2. Diretrizes de Autonomia e Segurança

* **Autonomia do Agente IA:** Trata-se de uma aplicação estritamente restrita ao meu uso pessoal. O agente do Claude terá **100% de autonomia e permissão total** para interagir com os dados, atualizar registros e executar chamadas na aplicação sem travas burocráticas de permissão, visto que não há dados sensíveis de terceiros envolvidos.
* **Desenvolvimento Feature a Feature:** Cada recurso (contas, faturas, extratos, orçamentos) deve ser codificado garantindo que a funcionalidade correspondente no servidor MCP seja disponibilizada simultaneamente, permitindo interações contínuas do Claude desde as primeiras fases do sistema.

### 4.3. Infraestrutura e Deploy

* **Hospedagem:** Todo o ambiente (API, Dashboard e Servidor MCP) será implantado e mantido na infraestrutura em nuvem do **Railway**, garantindo suporte a implantação contínua e disponibilidade.