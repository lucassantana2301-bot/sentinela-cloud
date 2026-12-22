# Sentinela Cloud

Scanner de segurança em nuvem, em português. Verifica um projeto do Google Cloud, aponta o que está
exposto, explica como corrigir e liga cada achado aos controles do NIST SP 800-53 e à LGPD.

**Só lê.** Nunca altera nada no ambiente verificado.

## Experimente sem conta na nuvem

Precisa do Node.js 22.12 ou mais novo.

```bash
npm ci
npm run build
npm run sentinela -- varrer --demo
```

```text
8 achado(s): 2 crítica, 3 alta, 2 média, 1 baixa

[CRÍTICA] Bucket acessível publicamente (SEN-STO-001)
  Recurso:  loja-exemplo-fotos (us)
  Achado:   Aberto para allUsers (roles/storage.objectViewer).
  Corrigir: Remova "allUsers" e "allAuthenticatedUsers" do bucket e ative a prevenção de acesso público.
  NIST AC-3, SC-28 · LGPD Art. 46, Art. 48
```

## Painel web

Mostra a pontuação do projeto, a evolução entre varreduras e o que corrigir primeiro. Abre com uma loja inventada.

```bash
npm run web
```

Acesse http://localhost:3000. Para ver o seu projeto, gere a varredura em JSON e use **Abrir minha varredura**.
Abra vários arquivos do mesmo projeto de uma vez para ver a evolução.

```bash
npm run -s sentinela -- varrer --projeto SEU_PROJETO --formato json --saida achados-hoje.json
```

O arquivo é lido só no navegador; o painel não envia nada. Ele é um site estático: `npm run web:build` gera
a pasta `apps/web/out`, que pode ser hospedada em qualquer lugar. Numa subpasta, defina `SENTINELA_BASE_PATH=/subpasta`.

## O que verifica

| Regra | Achado | Gravidade | NIST |
|---|---|---|---|
| SEN-IAM-001 | Acesso concedido ao público no projeto | Crítica | AC-3, AC-6 |
| SEN-IAM-002 | Owner/Editor para pessoa ou grupo | Alta | AC-6 |
| SEN-IAM-003 | Owner/Editor para conta de serviço | Alta | AC-6 |
| SEN-NET-001 | Firewall libera todo o tráfego | Crítica | SC-7, CM-7 |
| SEN-NET-002 | SSH ou RDP aberto para a internet | Alta | SC-7, CM-7 |
| SEN-NET-003 | Máquina com IP público | Média | SC-7 |
| SEN-STO-001 | Bucket público | Crítica | AC-3, SC-28 |
| SEN-STO-002 | Bucket sem prevenção de acesso público | Baixa | AC-3 |
| SEN-LOG-001 | Registro de acesso a dados desativado | Média | AU-2, AU-12 |

## Varrer um projeto real

Varra só projetos seus ou com autorização de quem responde por eles.

### No Cloud Shell

É o caminho mais simples: o [Cloud Shell](https://shell.cloud.google.com) já tem a sua credencial, sem login extra.
Depois do `npm ci` e do `npm run build`:

```bash
export PROJETO=SEU_PROJETO
```

```bash
gcloud services enable cloudasset.googleapis.com cloudresourcemanager.googleapis.com --project "$PROJETO"
```

```bash
GOOGLE_CLOUD_QUOTA_PROJECT="$PROJETO" npm run sentinela -- varrer --projeto "$PROJETO"
```

### No seu computador

1. Entre com a sua conta. Não crie chave JSON de conta de serviço.

   ```bash
   gcloud auth application-default login
   gcloud auth application-default set-quota-project SEU_PROJETO
   ```

2. Ative as APIs.

   ```bash
   gcloud services enable cloudasset.googleapis.com cloudresourcemanager.googleapis.com --project SEU_PROJETO
   ```

3. A conta precisa de `roles/cloudasset.viewer`, `roles/iam.securityReviewer` e, no projeto de cota,
   `roles/serviceusage.serviceUsageConsumer`.

4. Varra.

   ```bash
   npm run sentinela -- varrer --projeto SEU_PROJETO
   ```

Use `--falhar-em alta` para o comando sair com código 1 num pipeline. `--ajuda` lista todas as opções.

## Painel: BigQuery e Looker Studio

Rode no Cloud Shell, macOS ou Linux. No PowerShell o `<` não funciona: cole `bigquery/views.sql` no console do BigQuery.

Cada varredura vira uma linha, com os achados aninhados. Uma varredura limpa também é gravada; sem ela,
o painel mostraria problemas já corrigidos.

```bash
bq mk --dataset --location=US SEU_PROJETO:sentinela
```

```bash
npm run -s sentinela -- varrer --projeto SEU_PROJETO --formato ndjson --saida varredura.ndjson
```

```bash
bq load --source_format=NEWLINE_DELIMITED_JSON sentinela.varreduras varredura.ndjson bigquery/varreduras.schema.json
```

```bash
bq query --use_legacy_sql=false < bigquery/views.sql
```

No Looker Studio, adicione as views como fontes do BigQuery:

| View | Uso no painel |
|---|---|
| `achados_atuais` | Tabela do que corrigir agora, ordenada por `severity_rank` |
| `evolucao` | Gráfico de linha por gravidade ao longo do tempo |
| `historico` | Quando cada achado surgiu e se ainda está aberto |

O resultado mostra onde atacar o ambiente. Restrinja o acesso ao dataset e ao painel.

## Ambiente de teste

`infra/demo` cria, com Terraform, um ambiente com falhas de propósito. Use um projeto novo e vazio:
o módulo só roda com `confirm_vulnerable=true`.

```bash
terraform -chdir=infra/demo init
```

```bash
terraform -chdir=infra/demo apply -var project_id=SEU_PROJETO -var confirm_vulnerable=true
```

Destrua ao terminar. IP público e máquina ligada podem gerar cobrança.

```bash
terraform -chdir=infra/demo destroy -var project_id=SEU_PROJETO -var confirm_vulnerable=true
```

## Limites conhecidos

- Olha um projeto por vez. Papéis herdados de pasta ou organização não aparecem.
- Em firewall, lê só as regras da VPC. Não avalia prioridade, regras de bloqueio nem políticas hierárquicas,
  então pode acusar uma porta que outra regra já fecha.
- Em buckets, lê a política de IAM. Não vê permissão dada a um arquivo específico (ACL de objeto).
- Não verifica MFA, que fica no Google Workspace.
- O inventário do Google pode levar alguns minutos para refletir uma mudança.
- A relação com a LGPD é orientação técnica, não parecer jurídico.

## Arquitetura

```text
packages/core          modelo comum, regras e exportação; não conhece nenhuma nuvem
packages/provider-gcp  lê o Google Cloud e traduz para o modelo comum
apps/cli               linha de comando
apps/web               painel em Next.js, estático
bigquery/              esquema da tabela e views do painel
infra/demo             ambiente vulnerável em Terraform
```

As regras ficam no núcleo e valem para qualquer nuvem. Para incluir a AWS, basta um novo provedor.

## Próximas fases

- [x] 1. Google Cloud, CLI, BigQuery
- [ ] 2. AWS
- [x] 3. Painel web em Next.js
- [ ] 4. Relatório em PDF para gestores
