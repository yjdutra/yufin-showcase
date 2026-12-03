# Entidades

Etapa 03 (Marco B) · Rota `/entidades` · Tokens e componentes: [design-system](../design-system.md) · Moldura: [shell](shell.md)

Desenho do `frontend` no B4, revisado pelo `ui-ux` com os dados reais (revisão visual do Marco B). Esta spec registra o que ficou valendo e os ajustes pedidos.

## Objetivo

Entidade é quem está do outro lado do lançamento: estabelecimento, pessoa, empresa ou governo. Ela nasce na importação com o nome do extrato ("Dl*Uberrides", "Mp *Mercadinho") e ganha do Claude, ou do Yuri, um **apelido** ("Uber") e uma **categoria padrão** ("Aplicativo"). O apelido é o texto principal em Lançamentos e na Visão geral; a categoria padrão vale para todos os lançamentos da entidade que não foram categorizados à mão.

**Pergunta principal:** "Com quem eu gasto, e cada um está com o nome e a categoria certos?"

É a tela de conferência do trabalho do Claude: o Yuri bate o olho, corrige um apelido ou uma categoria e segue. A ação frequente é **editar o apelido**; a segunda, **trocar a categoria padrão**.

## Hierarquia de informação

1. Apelido (o nome que o Yuri reconhece) e, embaixo, a descrição original do extrato (prova de quem é).
2. Total no período (com sinal: entidade de onde vem dinheiro, como o salário, aparece em `income`).
3. Categoria padrão (chip).
4. Tipo, número de lançamentos e data do último.

## Parâmetros da URL

| Param | Valores | Efeito |
|---|---|---|
| `mes` | `AAAA-MM` | Totais, contagens e "Última" só daquele mês (`from`/`to`). Ausente = **todo o período** (padrão) |
| `q` | texto | Busca no apelido, na descrição original e nos aliases (sem acento/caixa), debounce 300 ms, `replace: true` |
| `sem` | `true` | Só entidades com lançamento sem categoria no período |

Links que chegam aqui: "Todas as entidades →" da Visão geral (`?mes=` do mês aberto) e a navegação principal (sem parâmetros).

## Desktop 1280×800

Área útil 984 px.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Entidades                                                         ┌ Setembro de 2026     ⌄ ┐ │
│ O apelido é o nome que aparece nos lançamentos e na Visão geral.  └────────────────────────┘ │
│                                                                                              │
│ ┌ ⌕ Buscar ────────────────────┐ ┌ ☐ Sem categoria ┐                                         │
│ └──────────────────────────────┘ └─────────────────┘                                         │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ Apelido                         Categoria              Tipo       Total ↓  Lanç.  Última    │ │  thead sticky
│ ├──────────────────────────────────────────────────────────────────────────────────────────┤ │
│ │ Empresa Exemplo ✎               ( ● ▢ Salário ⌄ )      Empresa ⌄ +R$ 6.500,00   1  05/09 › │ │
│ │ Transferência recebida pelo Pix…                                                         │ │
│ ├──────────────────────────────────────────────────────────────────────────────────────────┤ │
│ │ Supermercado Exemplo ✎          ( ● ▢ Mercado ⌄ )      Empresa ⌄  −R$ 612,40   28  30/09 › │ │
│ │ Supermercado Exemplo Ltda                                                                │ │
│ ├──────────────────────────────────────────────────────────────────────────────────────────┤ │
│ │ Mercadinho ✎                    ( ▢ Categorizar )      Empresa ⌄   −R$ 35,10    2  27/09 › │ │
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
│                              120 entidades em todo o período.                                │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Cabeçalho e filtros

- h1 "Entidades" + frase de apoio `text-sm` `muted-foreground`: "O apelido é o nome que aparece nos lançamentos e na Visão geral."
- À direita, **seletor de período**: `<select>` nativo 220 × 44 com "Todo o período" e os meses do primeiro lançamento até o mês corrente (mais recente primeiro; meses futuros com parcelas também entram). Valor diferente do padrão: borda `primary` + texto 500 (mesma regra dos selects de Lançamentos). `label` sr-only "Período dos totais".
- Linha de filtros (gap 12): busca 320 × 44 (`aria-label="Buscar entidade"`) e o botão-alternância **"Sem categoria"** (`aria-pressed`, 44 alto, borda `input`; pressionado: borda `primary` e caixa marcada com o ícone `Check` 12 px em `primary-foreground` sobre `primary`, não um ponto).
- "Limpar filtros" (link `primary`) só com `q` ou `sem` ativo, no estado sem resultado.

### Tabela

`<table class="table-fixed">` num card (`overflow: clip`), cabeçalho sticky `text-xs`/500 `muted-foreground`, 40 alto, fundo `card`.

| Coluna | Largura | Conteúdo |
|---|---|---|
| **Apelido** | flexível (≈ 300 px em 1280) | Linha 1: botão de edição com o apelido `text-md`/500 `truncate` + lápis 14 px que aparece no hover/foco. Linha 2: descrição original `text-xs` `muted-foreground` `truncate` com `title`, só quando difere do apelido |
| **Categoria** | 224 | Chip de categoria (§5.8). Sem categoria: chip tracejado "Categorizar" |
| **Tipo** | 120 | `<select>` sem borda (borda `input` no hover/foco): Empresa · Pessoa · Governo · Não sei |
| **Total** ↕ | 136 | `text-md`/500 tabular, à direita. Com sinal: `−R$` em `foreground`, `+R$` em `income`, zero em `muted-foreground` |
| **Lançam.** ↕ | 72 | `text-sm` tabular, à direita |
| **Última** ↕ | 80 | `dd/mm` `text-sm` `muted-foreground` tabular, à direita (`dd/mm/aa` se não for o ano corrente) |
| (abrir) | 48 | Link 44 × 44 com `ChevronRight`, `aria-label="Ver lançamentos de Uber"` |

- **Larguras (ajuste da revisão):** o desenho do B4 (Tipo 128, Total 144, Lançam. 96, Última 104, abrir 52) deixava ~236 px para o apelido, e um apelido de 21 caracteres saía cortado em 1280. Apelido é a coluna que identifica a linha: as colunas numéricas encolhem para o tamanho do conteúdo.
- Linha com **altura fixa de 68 px** (com ou sem a descrição original), divisor 1 px `border`. Hoje as linhas alternam 64 e 75 px, e o ritmo da lista fica irregular.
- Hover da linha `bg-muted/50` e clique na área livre → Lançamentos da entidade no mesmo recorte (`?entidade=<id>&mes=…`, ou `&periodo=tudo` em "Todo o período"). O link acessível é o chevron; os controles da linha (apelido, chip, tipo) não navegam.
- Ordenação: cabeçalhos Total, Lançam. e Última são botões (`aria-sort` no `th`); primeiro clique decrescente, segundo crescente. O padrão é |total| decrescente, que é a ordem da API; as outras ordens valem sobre o que já carregou (200 por página). Alvo dos botões de ordenação: 44 de altura (hoje 40).
- Rodapé: "Mostrar mais" (neutro, 44) enquanto houver página; no fim, "120 entidades em todo o período." / "… em setembro de 2026." (`text-sm` `muted-foreground`).

### Editar o apelido (desktop)

1. Clique no apelido (ou Enter/Espaço com foco nele) → o botão vira `<input>` 44 alto, borda `primary`, `text-base`/500, texto selecionado, `maxLength` 80, `aria-label="Apelido de Uber"`.
2. **Enquanto edita, a descrição original some** (ou a linha ganha altura para os dois): hoje o input de 44 px com margem negativa cobre metade da linha de baixo (a descrição original aparece cortada sob o campo).
3. Enter ou sair do campo (blur) → grava se mudou e não está vazio (`merchants.update` com `displayName`), atualização otimista; Esc → cancela. O foco volta ao botão do apelido.
4. Toast (§5.10): "Apelido trocado para **Operadora**." + **Desfazer**.
5. Vazio ou igual ao atual → não grava, sem toast.

### Trocar a categoria padrão

- Chip abre o popover de categoria (§5.8) **sem** "Lembrar para os parecidos" (a entidade já é o "lembrar"). Ordem das categorias: receitas primeiro se o total é positivo.
- Escolher → `merchants.update` com `categoryId`, que reclassifica os lançamentos não manuais da entidade na mesma operação. Toast: "Uber agora é Aplicativo; 90 lançamentos reclassificados." (sem reclassificados: "Uber agora é Aplicativo."; sem categoria: "Uber ficou sem categoria.") + **Desfazer**. Opção "Tirar a categoria" quando há categoria.

### Trocar o tipo

`<select>` nativo; mudar grava na hora (`merchants.update` com `kind`), otimista, toast "Fulano: tipo pessoa." + Desfazer. O tipo não muda a contabilidade: serve ao Claude (pessoa × empresa) e à leitura.

## Smartphone 390×844

```
┌────────────────────────────────────┐
│ ▣ YuFin                      ( ◯ ) │
├────────────────────────────────────┤
│ Entidades                          │  h1
│ O apelido é o nome que aparece nos │  frase de apoio logo abaixo do h1
│ lançamentos e na Visão geral.      │
│ ┌ Todo o período             ⌄ ┐   │  select largura total
│ └──────────────────────────────┘   │
│ ┌ ⌕ Buscar ──────┐ ┌☐ Sem categ.┐  │
│ └────────────────┘ └────────────┘  │
│ ┌────────────────────────────────┐ │
│ │ Empresa Exemplo +R$ 13.000,00  │ │  linha 1: apelido (link) · total
│ │ ( ● Salário ⌄ ) · 2 lanç.   ✎  │ │  linha 2: chip · contagem · lápis 44
│ ├────────────────────────────────┤ │
│ │ Supermercado Exemplo Centro    │ │
│ │                 −R$ 2.840,10   │ │
│ │ ( ● Mercado ⌄ ) · 118 lanç. ✎  │ │
│ └────────────────────────────────┘ │
├────────────────────────────────────┤
│ ▦ Visão  ☰ Lanç.  ▭ Faturas  ⌂ Ent.│
└────────────────────────────────────┘
```

- Lista em um card só (`divide-y`), padding 12 × 16. Linha 1: apelido `text-md`/500 `truncate` como **link** para Lançamentos da entidade (no toque, o apelido navega; quem edita é o lápis) e o total `text-md`/500 tabular `whitespace-nowrap` à direita. Linha 2: chip (máx. 60% da largura) · "118 lançamentos" `text-xs` `muted-foreground` · lápis 44 × 44 alinhado à direita (`aria-label="Editar apelido de Uber"`).
- A contagem usa a forma curta "118 lanç." quando não cabe inteira (hoje vira "24 lan…").
- **Ordem do cabeçalho (ajuste da revisão):** h1 → frase de apoio → select de período (largura total). Hoje o select fica entre o h1 e a frase.
- Edição: o lápis troca a linha 1 por um input de largura total (o total some enquanto edita); Enter ("Concluído" no teclado, `enterKeyHint="done"`) grava, Esc ou tocar fora cancela/grava como no desktop. Foco volta ao lápis.
- Sem ordenação e sem coluna Tipo no celular (o tipo é trabalho de mesa).
- Popover de categoria vira folha inferior (§5.8).

## Estados

| Estado | O que aparece |
|---|---|
| **Vazio** (nada importado) | h1 + card "Nada importado ainda" (§5.11) |
| **Carregando** | Cabeçalho e filtros; card com 8 linhas de altura reservada em `muted` estático, `aria-busy` |
| **Sem resultado** | No card: "Nenhuma entidade com esses filtros em setembro de 2026." + "Limpar filtros". Com só "Sem categoria": "Nenhuma entidade sem categoria em setembro de 2026." (sem parabéns) |
| **Erro** | Aviso de erro de seção + "Tentar de novo"; filtros continuam |
| **Trocando filtro/período** | Lista anterior com opacidade 0,7 e `aria-busy` até chegar a nova (`keepPreviousData`) |
| **Erro ao gravar** | O valor volta ao anterior e o toast de erro "Não deu para alterar Uber. Tente de novo." com "Tentar de novo" |

## Interações

| Ação | Resultado |
|---|---|
| Clique no apelido (desktop) / lápis (celular) | Edição inline do apelido |
| Chip | Popover de categoria; escolha grava a categoria padrão |
| Select de tipo | Grava o tipo |
| Clique na linha (desktop) / no apelido (celular) / chevron | `/lancamentos?entidade=<id>` + `mes` ou `periodo=tudo` |
| Período | Troca `?mes` (ausente = todo o período), `replace: false` |
| Busca / Sem categoria | Atualizam `q` / `sem` |
| Desfazer no toast | `POST /api/operations/:id/undo`, volta apelido/categoria/tipo e os lançamentos reclassificados |

## Critérios de revisão (fechamento)

- [ ] 1280×800: apelidos de até ~28 caracteres ("Supermercado Exemplo Centro") inteiros; valores tabulares alinhados à direita; cabeçalho fixo ao rolar; sem scroll horizontal.
- [ ] Linhas com altura uniforme, com ou sem descrição original.
- [ ] Editar apelido: o campo não cobre texto vizinho; Enter grava, Esc cancela, foco volta; toast com Desfazer que restaura.
- [ ] Trocar a categoria de uma entidade muda a categoria dos lançamentos dela em Lançamentos e na Visão geral; Desfazer volta tudo.
- [ ] 390×844: total nunca quebra; chip, lápis e apelido com alvo ≥ 44; frase de apoio logo abaixo do h1.
- [ ] Apelido e descrição com `<b>`, `javascript:` ou texto longo aparecem literais e truncados.
- [ ] Claro e escuro; sem erro de console nem de CSP.
