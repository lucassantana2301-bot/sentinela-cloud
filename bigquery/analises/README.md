# Análises do histórico de varreduras

Nove perguntas de gestor, uma por arquivo. Cada arquivo traz o porquê da pergunta, o resultado esperado e a
pegadinha de interpretação. Para virar painel, siga o [roteiro do Data Studio](looker-studio.md).

| Arquivo | Pergunta |
|---|---|
| `01_tempo_ate_corrigir.sql` | Quanto tempo levamos para corrigir, por gravidade? |
| `02_falhas_que_voltaram.sql` | Quais falhas foram corrigidas e voltaram? |
| `03_conserto_que_fecha_mais_caminhos.sql` | Por qual conserto começar para fechar mais caminhos de ataque? |
| `04_evolucao_da_nota.sql` | Nossa nota está melhorando? |
| `05_abertas_ha_mais_tempo.sql` | Quais falhas estão abertas há mais tempo? |
| `06_onde_o_risco_se_concentra.sql` | Em quais recursos o risco se concentra? |
| `07_ritmo_da_equipe.sql` | Estamos consertando mais rápido do que surgem falhas novas? |
| `08_da_para_confiar_nos_numeros.sql` | Dá para confiar nos números deste painel? |
| `09_quem_virou_dono.sql` | Alguém virou dono do projeto? (traz e-mail: não ponha no painel) |

O `00_base_episodios.sql` não responde pergunta. Ele cria a view `episodios`, que transforma as fotos de cada
varredura em "abriu tal dia, fechou tal dia". As análises 01, 02, 03, 05, 06, 07 e 09 leem essa view.
Ela usa a view `nao_verificados`, do arquivo `bigquery/views.sql`, para não chamar de corrigido o que só deixou de ser lido.

## O que foi testado e o que não foi

- **A lógica foi executada**, em um banco local (DuckDB), com o esquema de `varreduras.schema.json`.
  Os números de "resultado esperado" saíram dessa execução. A nota da análise 04 bateu com a do Sentinela em
  todas as varreduras do exemplo, e a view `episodios` bateu com a comparação do próprio motor (`compareScans`) em 250
  históricos sorteados, com recursos ilegíveis, listas vazias, troca de dono e regra de firewall que passa a liberar tudo.
- **A sintaxe do BigQuery não foi executada no BigQuery**, porque não havia conta. O texto passou por um leitor
  de SQL que conhece o dialeto (sqlglot), e as funções menos comuns foram conferidas em resumos de busca da
  documentação oficial, sem abrir cada página.
- **A loja de demonstração mudou depois.** Os números de "resultado esperado" são da loja antiga: rodando agora, os seus serão
  outros.
- **O roteiro do painel não foi clicado.** Nomes de menu podem variar um pouco.

Confira você mesmo antes de rodar, de graça. O `--dry_run` valida o SQL e mostra quantos bytes seriam lidos, sem
executar:

```bash
bq query --dry_run --use_legacy_sql=false < bigquery/analises/04_evolucao_da_nota.sql
```

O exemplo tem oito varreduras semanais da loja de demonstração e um segundo projeto sem falhas. As varreduras incluem
uma falha que volta, um recurso que não pôde ser lido e uma carga repetida. Tudo inventado.

## Como rodar

Use o Cloud Shell, macOS ou Linux, na raiz do projeto. No PowerShell o `<` não funciona: cole o SQL no console.

Antes de tudo, rode isto no mesmo terminal. Sem ele, os arquivos criados com `>` nos passos abaixo podem ser lidos por outros usuários
do computador:

```bash
umask 077
```

1. **Varra e guarde o arquivo com a data.** A pasta `resultados/` já está fora do Git. Guarde esses arquivos: eles
   são o seu histórico de verdade, e o BigQuery é só uma cópia (veja o limite de 60 dias, abaixo).

   ```bash
   mkdir -p resultados
   ```

   ```bash
   npm run -s sentinela -- varrer --projeto SEU_PROJETO --formato ndjson --saida resultados/varredura-$(date +%F).ndjson
   ```

   O Sentinela não grava por cima de arquivo que já existe. Para uma segunda varredura no mesmo dia, use outro nome,
   como `resultados/varredura-2026-12-22-tarde.ndjson`.

2. **Carregue.** Se ainda não criou o conjunto de dados `sentinela`, veja "Histórico no BigQuery" no
   [README principal](../../README.md#histórico-no-bigquery).

   ```bash
   bq load --source_format=NEWLINE_DELIMITED_JSON sentinela.varreduras resultados/varredura-$(date +%F).ndjson bigquery/varreduras.schema.json
   ```

3. **Crie as views, nesta ordem.** Basta uma vez. Se você usou o `views.sql` da versão 1, rode de novo: o antigo dava
   como fechado o achado cujo recurso não pôde ser lido. A tabela não muda, e nada precisa ser recarregado.

   ```bash
   bq query --use_legacy_sql=false < bigquery/views.sql
   ```

   ```bash
   bq query --use_legacy_sql=false < bigquery/analises/00_base_episodios.sql
   ```

4. **Carregue os caminhos de ataque.** Só a análise 03 precisa. A exportação `ndjson` ainda não os inclui, então
   eles saem do formato `json`:

   ```bash
   npm run -s sentinela -- varrer --projeto SEU_PROJETO --formato json --saida resultados/varredura-$(date +%F).json
   ```

   ```bash
   jq -c '.scanId as $scan | .inventory as $inv | .attackPaths[]? | .id as $path | .severity as $sev | .shorter as $rest | .brokenBy[]
     | {scan_id: $scan, scanned_at: $inv.collectedAt, provider: $inv.provider, scope: $inv.scope, path_id: $path,
        path_severity: $sev, finding_id: ., leaves_shorter: ($rest != null and (. as $id | $rest.brokenBy | index($id) == null))}' resultados/varredura-$(date +%F).json > resultados/caminhos.ndjson
   ```

   ```bash
   bq load --source_format=NEWLINE_DELIMITED_JSON sentinela.caminhos resultados/caminhos.ndjson scan_id:STRING,scanned_at:TIMESTAMP,provider:STRING,scope:STRING,path_id:STRING,path_severity:STRING,finding_id:STRING,leaves_shorter:BOOLEAN
   ```

   Se `caminhos.ndjson` ficou vazio, pule a carga.

   Aqui só entra o caminho que uma correção sozinha interrompe. O que pede duas ou mais juntas fica de fora desta análise: veja no
   painel ou no relatório.

5. **Rode a análise.**

   ```bash
   bq query --use_legacy_sql=false < bigquery/analises/01_tempo_ate_corrigir.sql
   ```

Quer treinar sem projeto próprio? Troque `--projeto SEU_PROJETO` por `--demo`. As análises 03, 04, 05, 06 e 08 já
respondem com uma varredura. As análises 01, 02, 07 e 09 falam de mudança: precisam de duas ou mais varreduras com algo
diferente entre elas, e a demonstração é sempre igual.

## Limites do BigQuery sandbox (grátis, sem cartão)

Consulta feita em 22/12/2026.

| Regra | O que muda aqui |
|---|---|
| Tabelas, views e partições somem depois de 60 dias [1] | Guarde os arquivos e recrie a tabela (abaixo) |
| Sem DML: `INSERT`, `UPDATE`, `DELETE` e `MERGE` não funcionam [1] | A carga usa `bq load`. As análises só leem e já descontam carga repetida |
| 1 TiB de consulta por mês [1][2] | Sobra muito: veja a conta abaixo |
| 10 GiB de armazenamento, que não voltam ao apagar [1] | Uma varredura do exemplo ocupa cerca de 6 KB |
| Sem envio contínuo nem carga agendada pelo BigQuery Data Transfer Service [1] | A carga é manual |

[1] [Sandbox do BigQuery](https://docs.cloud.google.com/bigquery/docs/sandbox), lido por resumo de busca.
[2] [Preços do BigQuery](https://cloud.google.com/bigquery/pricing), página aberta e lida.

Sem conta de faturamento no projeto não há onde cobrar: passou do limite, a consulta dá erro. **Não ative o
faturamento** para seguir este roteiro.

### Renovar antes dos 60 dias

O prazo conta da criação da tabela, então o histórico inteiro some de uma vez. A data aparece em "Detalhes" da
tabela, no console. Antes dela, com todos os arquivos em `resultados/`:

```bash
cat resultados/varredura-*.ndjson > resultados/tudo.ndjson
```

Confira se `tudo.ndjson` tem todas as varreduras (uma por linha). O próximo comando apaga a tabela:

```bash
wc -l resultados/tudo.ndjson
```

```bash
bq rm -t sentinela.varreduras
```

```bash
bq load --source_format=NEWLINE_DELIMITED_JSON sentinela.varreduras resultados/tudo.ndjson bigquery/varreduras.schema.json
```

Views também vencem: rode de novo o `views.sql` e, depois dele, o `00_base_episodios.sql`.

### Por que nenhuma consulta lê demais

- Cada uma cita só as colunas que usa. `SELECT *` só aparece sobre resultados já reduzidos. No BigQuery, o que conta
  é a coluna lida, e `LIMIT` não diminui a conta [2].
- O mínimo é 10 MB por tabela citada na consulta [2]. A varredura do exemplo tem 6 KB, então levaria mais de 1.600
  varreduras para passar do mínimo.
- Na pior hipótese, contando cada citação da tabela em separado, inclusive dentro das views, atualizar as nove análises
  gasta cerca de 2,6 GB. Cabem umas 400 atualizações no limite do mês.
- **A tabela não é particionada, de propósito.** Partição economiza leitura em tabela grande, e esta não passa do
  mínimo. No sandbox ainda atrapalharia: partição por data vence 60 dias depois da própria data, e uma varredura
  antiga sumiria assim que fosse recarregada.

## O que a tabela ainda não conta

- **Falha que piorou sem mudar de gravidade**, como uma regra de firewall que abriu mais uma porta. O ID é o mesmo, e a
  tabela não guarda as partes abertas. O alerta e o painel web mostram.
- **O tipo do recurso não lido que veio sem nome.** Na dúvida, nenhuma falha do projeto é dada como corrigida naquela
  varredura, fora as de permissão e registro.
- **Bucket com política ilegível e trava de acesso público ligada.** A falha pode seguir como "recurso não lido" até a
  política voltar a ser lida.

## Cuidado com o resultado

As análises mostram onde atacar o ambiente. Não publique o resultado, e dê acesso ao conjunto de dados só a quem
precisa.

### Prazo e como apagar

A tabela tem e-mails de pessoas, nomes de recursos e IPs, em todas as varreduras guardadas. Com faturamento ligado, ela fica até
você apagar: **escolha um prazo** e anote quem é responsável por ele.

- **Tudo.** Apague a tabela dos achados, a dos caminhos e os arquivos em `resultados/`:

  ```bash
  bq rm -t sentinela.varreduras
  bq rm -t sentinela.caminhos
  ```

- **Só o que passou do prazo, ou uma varredura.** Tire o arquivo dela de `resultados/` e refaça a tabela com os outros, como em
  [Renovar antes dos 60 dias](#renovar-antes-dos-60-dias).
- **Uma pessoa.** Não há comando pronto: o e-mail está dentro do texto dos achados. É preciso limpar os arquivos e recarregar.

O Google ainda permite recuperar uma tabela apagada por alguns dias. O Data Studio guarda o resultado por até 12 horas: tire o acesso
e apague o relatório também.
