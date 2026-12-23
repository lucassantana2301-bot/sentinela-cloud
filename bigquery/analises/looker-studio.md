# Roteiro do painel no Data Studio (antigo Looker Studio)

Em abril de 2026, o Google voltou a chamar o Looker Studio de **Data Studio**
([anúncio](https://cloud.google.com/blog/products/data-analytics/looker-studio-is-data-studio)). É o mesmo produto, em
<https://datastudio.google.com>. A versão comum segue sem custo. A versão Pro é paga e não é necessária aqui.

Este roteiro foi escrito pela documentação e não foi clicado: se um nome de menu não
bater, procure o mais parecido.

## Antes de começar

1. Faça os passos 1 a 5 do [README](README.md) e rode as análises 01 a 08 no console do BigQuery. Se uma delas não
   funciona lá, não vai funcionar no painel.
2. Tenha pelo menos quatro varreduras em dias diferentes. Com uma só, os gráficos de tempo mostram um ponto.

## Como a página fica

```text
┌──────────────────────────────────────────────────────────────┐
│ Segurança da nuvem                         [ projeto ▾ ]     │
│ A. Dá para confiar nos números?  situação · última varredura │
├───────────────────┬───────────────────┬──────────────────────┤
│ B. Nota agora     │ C. Críticas       │ D. Mais antiga       │
│        59         │        1          │     49 dias          │
├───────────────────┴─────────┬─────────┴──────────────────────┤
│ E. Nota ao longo do tempo   │ F. Falhas abertas por gravidade│
│    linha, 0 a 100           │    colunas empilhadas          │
├─────────────────────────────┴────────────────────────────────┤
│ G. O que corrigir primeiro   tabela com barras               │
├─────────────────────────────┬────────────────────────────────┤
│ H. Onde o risco se concentra│ I. Surgiram x corrigidas       │
│    barras deitadas          │    colunas lado a lado         │
├─────────────────────────────┴────────────────────────────────┤
│ J. Tempo até corrigir   K. Abertas há mais tempo   L. Voltaram│
└──────────────────────────────────────────────────────────────┘
```

A ordem segue a conversa com um gestor: posso confiar? Como estamos? Está melhorando? O que faço agora? Os detalhes
ficam por último, para quem perguntar.

## Passo 1. Criar o relatório e a primeira fonte

1. Abra <https://datastudio.google.com> e entre com a mesma conta do BigQuery.
2. Clique em **Criar** > **Relatório**.
3. Na lista de conectores, escolha **BigQuery** e autorize.
4. Escolha **Consulta personalizada** (Custom query) e selecione o **seu projeto** como projeto de faturamento.
   Esse nome assusta, mas só indica qual projeto executa a consulta. No sandbox não há cobrança.
5. Abra `04_evolucao_da_nota.sql`, copie tudo e cole no campo.
6. Clique em **Adicionar** e dê à fonte o nome `04 Nota`.

Por que consulta personalizada, e não view: views vencem em 60 dias no sandbox, e a consulta colada continua no
relatório. O campo aceita um comando só, por isso os arquivos 01 a 08 não têm `;` no fim. Não cole o arquivo 00: ele
cria uma view e roda só no BigQuery. Nem o 09: ele mostra e-mail.

## Passo 2. As outras fontes

Em **Recurso** > **Gerenciar fontes de dados adicionadas** > **Adicionar fonte de dados**, repita para os outros
sete arquivos: `01 Tempo`, `02 Voltaram`, `03 Caminhos`, `05 Abertas`, `06 Concentração`, `07 Ritmo`, `08 Confiança`.

Em cada fonte, clique em **Editar** e confira:

- `dia`, `semana`, `vista_desde`, `ultima_em` e `voltou_por_ultimo_em` são do tipo **Data**.
- `parte_do_total` e `acumulado` são do tipo **Porcentagem**.
- `nota` tem agregação **Mínimo**. O padrão é Soma, e duas varreduras no mesmo dia dariam nota 118 em vez de 59.
- **Credenciais dos dados**: veja o passo 6 antes de compartilhar.

## Passo 3. Aparência

Em **Tema e layout**, escolha um tema escuro e ajuste o fundo para `#101012` e o texto para `#f5f5f7`. São as cores do
painel web, e as de gravidade foram testadas para daltonismo sobre esse fundo:

| Gravidade | Cor |
|---|---|
| Crítica | `#d42a4c` |
| Alta | `#f58a3c` |
| Média | `#f3d65a` |
| Baixa | `#5f88e6` |

Use essas quatro **só** para gravidade. Nos outros gráficos, use cinza-claro `#a1a1a6`. Se tudo tem cor, a cor não diz
nada.

## Passo 4. Os gráficos

Para cada um: **Adicionar um gráfico**, escolha o tipo, desenhe na página e preencha o painel da direita. **Configuração**
define os dados e **Estilo** define a aparência. Dê a cada gráfico a pergunta como título, com uma caixa de texto.

### A. Dá para confiar nos números?

- **Tipo:** tabela. **Fonte:** `08 Confiança`.
- **Dimensões:** `projeto`, `situacao`, `ultima_em`. **Métricas:** `varreduras`, `dias_sem_varrer`.
- **Estilo:** formatação condicional em `situacao`: se não for igual a "Confiável", texto em negrito laranja.
- **Por que tabela:** a resposta é uma frase, não uma quantidade. **Por que no topo:** se o dado está velho, quem lê
  precisa saber antes de ver o resto.

### B. Nota agora

- **Tipo:** visão geral (scorecard). **Fonte:** `04 Nota`. **Métrica:** `nota`, Mínimo.
- **Filtro:** incluir `mais_recente` igual a verdadeiro. Sem ele, o cartão mostra a pior nota da história.
- **Por que um número só:** é a manchete. Um velocímetro ocuparia mais espaço para dizer o mesmo.

### C. Críticas abertas

- **Tipo:** visão geral. **Fonte:** `05 Abertas`. **Métrica:** Record Count (contagem de registros).
- **Filtro:** incluir `gravidade` igual a `Crítica`.
- **Por que ao lado da nota:** uma nota 80 com uma falha crítica continua sendo problema. Um número corrige o outro.

### D. Falha aberta mais antiga

- **Tipo:** visão geral. **Fonte:** `05 Abertas`. **Métrica:** `dias_aberta`, com agregação **Máximo**.
- **Título:** "Mais antiga (dias, pelo menos)". A idade real pode ser maior.

### E. Nota ao longo do tempo

- **Tipo:** série temporal (linha). **Fonte:** `04 Nota`. **Dimensão:** `dia`. **Métrica:** `nota`, Mínimo.
- **Estilo:** eixo vertical de **0 a 100** fixo, marcar os pontos, sem legenda (há uma linha só).
- **Por que linha:** o olho lê inclinação como tendência. **Por que eixo fixo:** no automático, ir de 30 para 34
  parece um salto enorme.
- **O que contar ao gestor (dados do exemplo):** a queda de 45 para 25 em 16/11 é a regra de firewall que voltou. O pico de 70
  em 30/11 é falso: naquele dia um recurso não foi lido.

### F. Falhas abertas por gravidade

- **Tipo:** gráfico de colunas empilhadas. **Fonte:** `04 Nota`. **Dimensão:** `dia`.
- **Métricas, nesta ordem:** `criticas`, `altas`, `medias`, `baixas`, todas com Mínimo. **Ordenação:** `dia`, crescente.
- **Estilo:** crítica embaixo, as quatro cores do passo 3, legenda no topo.
- **Por que empilhada:** mostra o total e a mistura juntos. **Por que crítica embaixo:** só a primeira faixa sai do
  zero, e é a única fácil de comparar entre os dias.
- **Por que não juntar com o E:** nota e quantidade têm escalas diferentes. Dois eixos no mesmo gráfico deixam
  qualquer um "provar" a relação que quiser.

### G. O que corrigir primeiro

- **Tipo:** tabela com barras. **Fonte:** `03 Caminhos`.
- **Dimensões:** `o_que_corrigir`, `recurso`, `gravidade`, `como_corrigir`.
- **Métricas:** `caminhos_criticos_que_fecha`, `caminhos_que_fecha`, `deixam_a_maquina_exposta`.
- **Ordenação:** `caminhos_criticos_que_fecha`, decrescente. **Linha de resumo:** desligada.
- **Por que tabela:** quem vai agir precisa do nome do recurso e da instrução. **Por que sem total:** dois consertos
  podem fechar o mesmo caminho, e a soma contaria duas vezes.

### H. Onde o risco se concentra

- **Tipo:** gráfico de barras (deitadas). **Fonte:** `06 Concentração`.
- **Dimensão:** `recurso`. **Métrica:** `pontos`. **Ordenação:** `pontos`, decrescente. **Limite:** 10 barras.
- **Estilo:** uma cor só (`#a1a1a6`), rótulos de dados ligados, sem legenda.
- **Por que deitada:** nome de recurso é comprido e, em coluna, viraria texto inclinado. **Por que não pizza:** é
  difícil comparar fatias parecidas, e aqui 11 e 9 pontos são quase iguais.

### I. Surgiram x corrigidas

- **Tipo:** gráfico de colunas agrupadas. **Fonte:** `07 Ritmo`. **Dimensão:** `semana`, em ordem crescente.
- **Métricas:** `novas`, `voltaram`, `corrigidas`.
- **Estilo:** `novas` em branco `#f5f5f7`, `voltaram` em cinza `#a1a1a6`, `corrigidas` em verde `#4fc98f`. Legenda no topo.
- **Por que lado a lado:** a pergunta é qual coluna é maior. **Atenção:** semana sem mudança não aparece.

### J. Tempo até corrigir

- **Tipo:** tabela. **Fonte:** `01 Tempo`. **Dimensões:** `gravidade`.
- **Métricas:** `mediana_dias_ate_corrigir`, `corrigidas`, `abertas`, `dias_da_aberta_mais_antiga`.
- **Ordenação:** `severity_rank`, decrescente. Por nome, "Alta" viria antes de "Crítica".
- **Agregação:** Máximo na mediana, e **filtre um projeto por vez**: não existe conta que junte duas medianas prontas.
- **Por que tabela, e não barras:** a mediana sozinha engana. Ela precisa estar na mesma linha das abertas.

### K. Abertas há mais tempo

- **Tipo:** tabela. **Fonte:** `05 Abertas`. **Dimensões:** `falha`, `recurso`, `gravidade`, `precisao`,
  `conferencia`.
- **Métrica:** `dias_aberta`, Máximo, decrescente. **Linhas por página:** 10.
- **Estilo:** formatação condicional em `gravidade`: "Crítica" com `#d42a4c`.

### L. Falhas que voltaram

- **Tipo:** tabela. **Fonte:** `02 Voltaram`. **Dimensões:** `falha`, `recurso`, `aberta_agora`, `voltou_por_ultimo_em`.
- **Métrica:** `vezes_que_voltou`. Vazia é boa notícia: escreva isso em uma nota ao lado.

## Passo 5. Filtro de projeto

Só se você varre mais de um projeto.

1. **Adicionar um controle** > **Lista suspensa**, com o campo `projeto` da fonte `04 Nota`, e só uma seleção permitida.
2. O controle filtra pelo código interno do campo, e no BigQuery ele costuma ser diferente em cada fonte. Vá em
   **Recurso** > **Gerenciar nomes e IDs de campo** e dê ao campo `projeto` o mesmo ID nas oito fontes.
   Faça isso logo: mudar o ID depois desmonta os gráficos que já usam o campo.
3. Teste: escolha um projeto e veja se **todos** os gráficos mudam. O que não mudar ainda está com outro ID.

## Passo 6. Compartilhar com cuidado

Este painel é um mapa de onde atacar o seu ambiente, e pode mostrar e-mails de pessoas. Para o prazo e como apagar, veja o
[README](README.md#prazo-e-como-apagar).

- **Nunca** use "qualquer pessoa com o link". Convide pessoa por pessoa, como leitor.
- **Credenciais do proprietário:** quem abre vê os dados com o seu acesso, mesmo sem acesso ao BigQuery. É simples, e o
  perigo mora aí. **Credenciais do leitor:** cada um precisa ter acesso ao BigQuery. É a opção mais segura.
- Para portfólio, faça uma cópia só com dados de demonstração e escreva "dados fictícios" no topo. Não use captura
  de tela de projeto real, nem borrada.

## Passo 7. Manter

- O painel guarda o resultado por até 12 horas, que é o padrão do conector. Carregou agora e não mudou? Menu de três
  pontos > **Atualizar dados**.
- Antes de 60 dias, renove a tabela e as views ([como fazer](README.md#renovar-antes-dos-60-dias)). O
  painel volta a funcionar sozinho, porque os nomes são os mesmos.

## Fontes

Consultadas em 22/12/2026. O anúncio do nome foi aberto e lido. As demais foram lidas por resumo de busca:
[conexão com o BigQuery](https://docs.cloud.google.com/looker/docs/studio/connect-to-google-bigquery),
[credenciais](https://docs.cloud.google.com/looker/docs/studio/data-credentials-article),
[atualização dos dados](https://docs.cloud.google.com/looker/docs/studio/manage-data-freshness),
[filtro entre fontes](https://docs.cloud.google.com/looker/docs/studio/use-controls-across-data-sources) e
[formatação condicional](https://docs.cloud.google.com/data-studio/use-conditional-formatting-rules).
