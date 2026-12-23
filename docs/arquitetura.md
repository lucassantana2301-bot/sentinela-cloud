# Arquitetura

Duas ideias organizam o código:

- **As regras não sabem qual é a nuvem.** O provedor traduz o que leu para um modelo comum, e o núcleo só vê esse modelo.
- **O resultado fica com a pessoa.** Ele vai para a tela ou para um arquivo dela. Para fora, só um aviso sem nomes, e só se ela
  pedir.

Os motivos de cada escolha estão nas [ADRs](adr/README.md).

## Contexto

Quem fala com quem. O [modelo de ameaças](modelo-de-ameacas.md) analisa cada passagem de um bloco a outro.

```mermaid
flowchart LR
  subgraph computador["Computador de quem varre"]
    pessoa(["Pessoa"])
    cli["Linha de comando"]
    arquivo[("Arquivo da varredura")]
    memoria[("Memória do vigia")]
    painel["Painel no navegador"]
  end

  subgraph google["Google Cloud"]
    apis["Cloud Asset Inventory e Resource Manager"]
    bigquery[("BigQuery")]
  end

  subgraph amazon["AWS (experimental)"]
    awsapis["IAM, EC2, S3, RDS, CloudTrail e STS"]
  end

  subgraph terceiros["Serviço de aviso"]
    canal["ntfy ou Telegram"]
  end

  celular["Celular"]

  pessoa -->|"varrer ou vigiar"| cli
  cli -->|"só consultas de leitura"| apis
  cli -->|"só consultas de leitura, com --aws"| awsapis
  cli -->|"grava com permissão 0600"| arquivo
  cli <-->|"o que o celular já sabe"| memoria
  arquivo -->|"a pessoa abre"| painel
  arquivo -.->|"a pessoa carrega com bq load"| bigquery
  cli -.->|"opcional: aviso sem nomes"| canal
  canal --> celular
```

Linha tracejada é opcional. O painel não tem seta para fora: ele não faz requisição com a varredura.

## Componentes

A seta quer dizer "importa".

```mermaid
flowchart TB
  subgraph apps["apps"]
    cli["cli: comandos, relatório e vigia"]
    web["web: painel estático em Next.js"]
  end

  subgraph packages["packages"]
    gcp["provider-gcp: lê e traduz o Google Cloud"]
    aws["provider-aws: lê e traduz a AWS (experimental)"]
    notify["notify: escreve e entrega o aviso"]
    core["core: modelo, regras, caminhos e exportação"]
  end

  cli --> gcp
  cli --> aws
  cli --> notify
  cli --> core
  web -->|"só core/browser no navegador"| core
  web -.->|"só ao gerar a demonstração"| gcp
  web -.->|"só ao gerar a demonstração"| aws
  gcp --> core
  aws --> core
  notify --> core
```

| Parte | Faz | Não faz |
|---|---|---|
| `packages/core` | Modelo comum, catálogo, regras, caminhos de ataque, comparação entre varreduras, pontuação, consertos e linha do BigQuery | Não faz rede, não conhece a API de nenhuma nuvem e não usa biblioteca externa |
| `packages/provider-gcp` | Consulta o Google, confere a resposta com Zod e traduz para o modelo | Não decide o que é falha |
| `packages/provider-aws` | O mesmo, para uma conta da AWS. Recusa antes da rede qualquer pedido fora da lista de leituras. Experimental | Não decide o que é falha, e não calcula condição nem regra da organização |
| `packages/notify` | Decide o que merece aviso, escreve o texto e entrega | Não põe no texto nada que identifique o projeto |
| `apps/cli` | Junta as partes, mostra, grava, vigia, lembra o que já avisou, controla o ritmo dos avisos e define o código de saída | Não tem regra de segurança |
| `apps/web` | Lê o arquivo no navegador e mostra nota, mapa, plano, conserto pronto e histórico | Não envia a varredura |

A conta do que mudou entre duas varreduras mora só em `core`, em `compareScans`. Terminal, celular e painel usam a mesma, para
nenhum deles chamar de corrigido o que só deixou de ser lido.

Em volta do código:

- `bigquery/`: esquema da tabela, views e análises.
- `e2e/`: testes do painel pronto num navegador de verdade. O arquivo que eles abrem é gerado pela linha de comando.
- `scripts/`: o conferidor da rastreabilidade, a montagem e a conferência de uma versão e o teste de mutação.
- `infra/demo` e `lab`: ambientes com falhas de propósito.

## O que acontece numa varredura

```mermaid
flowchart TB
  id["Confere o ID do projeto"] --> coleta["Lê a política de acesso, os recursos e a política dos buckets"]
  coleta --> acesso{"Alguma consulta falhou?"}
  acesso -->|"sim"| para["Para com o código 3 e diz como resolver"]
  acesso -->|"não"| traduz["Confere o formato e traduz para o modelo comum"]
  traduz -->|"recurso estranho"| aviso["Vira aviso com nome"]
  traduz --> regras["Aplica as regras"]
  regras --> caminhos["Monta os caminhos de ataque"]
  caminhos --> saida["Texto, JSON ou linha do BigQuery"]
  caminhos -.->|"se pedido"| celular["Aviso no celular"]
```

## Como uma versão é publicada

```mermaid
flowchart LR
  tag["Tag de versão"] --> confere["Todas as conferências do projeto"]
  confere --> monta["Monta a linha de comando, o painel e as listas de componentes"]
  monta --> assina["Assina a procedência, sem rodar código do projeto"]
  assina --> rascunho["Cria um rascunho"]
  rascunho -->|"uma pessoa publica"| versao["Versão no GitHub"]
```

Cada etapa tem só a permissão de que precisa. Quem baixa confere com `node scripts/verificar-release.mjs PASTA`. O painel é
publicado à parte, só à mão e só a partir da `main`. Esses fluxos ainda não rodaram no GitHub.

## Para mudar com segurança

- **Outra nuvem:** um pacote novo em `packages/`, que devolva o mesmo `Inventory`. As regras de mesmo sentido valem sem mudar. O que só
  existe naquela nuvem vira regra com ID próprio, como em `rules-aws.ts`.
- **Regra nova:** o passo a passo está em [CONTRIBUTING.md](../CONTRIBUTING.md).
- **Campo novo na exportação:** atualize também `bigquery/varreduras.schema.json`. Um teste confere.
