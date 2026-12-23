# Alguém entrou? O que procurar nos registros

> **Nada desta página foi rodado numa conta real do Google.** Os nomes de campos, métodos e registros vieram de resumo de busca da
> documentação oficial, em 22/12/2026, e não das páginas inteiras. Teste cada busca antes com algo que você sabe que aconteceu, como
> um acesso que você mesmo deu.

O Sentinela mostra que a porta está aberta. Ele **não** diz se alguém passou por ela. Quem conta isso são os registros (logs) do
Google Cloud.

**Busca vazia não prova que ninguém entrou.** O registro podia estar desligado ou já ter vencido, ou a busca pode não servir para o
seu caso.

Já achou um sinal? Vá para [resposta.md](resposta.md).

## Os registros

| Registro | O que conta | Vem ligado? | Por quanto tempo | Pode cobrar? |
|---|---|---|---|---|
| **Atividade administrativa** | Mudanças: acesso dado, chave criada, firewall alterado | Sempre | 400 dias | Não |
| **Acesso a dados** | Leitura e gravação de dados, e uso de identidade alheia | Não, fora o BigQuery | 30 dias, ajustável | **Sim** |
| **Conexões do firewall** | Quem conectou em qual porta | Só na regra em que você ligar | 30 dias, ajustável | **Sim** |
| **Uso do bucket** | Pedidos feitos ao bucket, inclusive anônimos | É preciso configurar | Até você apagar | **Sim** |
| **Mensagens do banco** | Erros e, se configurado, conexões | Só os erros | 30 dias, no local padrão | **Sim**, pelo volume |

- Ligar um registro hoje não mostra ontem.
- Buscar não é cobrado. O que pode custar é ligar registro novo ou guardar por mais tempo. Confira o
  [preço](https://cloud.google.com/products/observability/pricing) antes.
- **Bucket público: o download anônimo não aparece em registro de auditoria**, nem com o acesso a dados ligado. Sem o registro de uso, a
  resposta honesta é "não dá para saber". Trate o que estava lá como visto por estranhos.
- O que acontece dentro da máquina, como login de SSH, não chega à nuvem sem um agente instalado.

## Qual busca usar

| Achado | O que procurar | Busca | Dá para ver sem ligar nada? |
|---|---|---|---|
| SEN-IAM-001, 002 e 003 | Papel amplo dado a quem você não conhece | C1, C3 | Sim |
| SEN-IAM-004 | Chave usada de um endereço estranho | C2, C3 | Mudanças sim, leituras não |
| SEN-IAM-005 | Pedido de credencial em nome de outra conta | C4 | Não |
| SEN-NET-001, 002 e 004 | Regra aberta por quem não devia; conexões de fora | C6, C7 | A mudança sim, as conexões não |
| SEN-VM-001 | A conta da máquina criando chave, máquina ou acesso | C3, C5 | Mudanças sim |
| SEN-STO-001 | Quem abriu o bucket, e quando | C8 | Só a abertura, não os downloads |
| SEN-SQL-001 | Rede liberada, cópia do banco, login estranho | C9 | Só a mudança |

**Só pode fazer três?** C1 (quem ganhou poder), C2 (chaves novas) e C5 (máquinas novas). As três usam o registro que já vem ligado.

Num caminho até o projeto, a que decide é a C3 com a conta da máquina: um programa comum quase nunca cria chave nem dá acesso.

## As buscas

No console, abra **Logging > Logs Explorer**, escolha o projeto, cole e rode. **Aumente o período**, no alto: período curto é a causa
mais comum de não achar nada. Troque o que está em `MAIÚSCULAS_COM_TRAÇO`.

Elas só leem. Pedem o papel Leitor de registros (`roles/logging.viewer`) e, para acesso a dados, Leitor de registros privados
(`roles/logging.privateLogViewer`).

Em cada resultado, olhe `principalEmail` (quem), `callerIp` (de onde) e `timestamp` (quando, em UTC).

### C1. Alguém ganhou poder no projeto

```
log_id("cloudaudit.googleapis.com/activity")
resource.type="project"
protoPayload.serviceName="cloudresourcemanager.googleapis.com"
protoPayload.methodName:"SetIamPolicy"
```

**Suspeito:** pessoa desconhecida, ou acesso dado por uma conta de serviço. Em `bindingDeltas`, `ADD` é acesso dado e `REMOVE` é
retirado. Convite para ser dono pode ter outro nome: busque também por `ProjectOwnership`.

### C2. Chave ou conta de serviço nova

```
log_id("cloudaudit.googleapis.com/activity")
protoPayload.methodName=("google.iam.admin.v1.CreateServiceAccountKey" OR "google.iam.admin.v1.UploadServiceAccountKey" OR "google.iam.admin.v1.EnableServiceAccountKey" OR "google.iam.admin.v1.CreateServiceAccount" OR "google.iam.admin.v1.SetIAMPolicy")
```

**Suspeito:** chave que ninguém pediu, chave reativada, várias em poucos minutos. É um jeito clássico de voltar depois.

### C3. O que uma conta andou fazendo

```
log_id("cloudaudit.googleapis.com/activity")
protoPayload.authenticationInfo.principalEmail="EMAIL_DA_CONTA"
```

Para uma chave só, troque a segunda linha por `protoPayload.authenticationInfo.serviceAccountKeyName:"ID_DA_CHAVE"`.

**Suspeito:** endereço novo, ação que ela nunca fez, muitas recusas seguidas por falta de permissão.

### C4. Alguém agindo no lugar de uma conta de serviço

Precisa do acesso a dados ligado na API do IAM. Pode gerar cobrança: ligue só nela.

```
log_id("cloudaudit.googleapis.com/data_access")
protoPayload.serviceName="iamcredentials.googleapis.com"
```

**Suspeito:** uma pessoa, ou uma conta nova, pedindo credencial de uma conta poderosa.

### C5. Máquina nova, ou chave SSH posta numa máquina

```
log_id("cloudaudit.googleapis.com/activity")
protoPayload.serviceName="compute.googleapis.com"
protoPayload.methodName=~"compute\.(instances\.(insert|setMetadata|setServiceAccount)|projects\.setCommonInstanceMetadata)$"
```

**Suspeito:** máquina grande ou com placa de vídeo, numa região que você não usa: é típico de mineração de moeda. Entrar por `gcloud
compute ssh` também muda os metadados, e isso é normal.

### C6. Firewall aberto ou alterado

```
log_id("cloudaudit.googleapis.com/activity")
resource.type="gce_firewall_rule"
protoPayload.methodName:"compute.firewalls."
```

**Suspeito:** origem `0.0.0.0/0`, regra criada e apagada em minutos, mudança feita pela conta de uma máquina.

### C7. Conexões que entraram por uma regra

Só existe se o registro da regra já estava ligado (SEN-NET-005).

```
log_id("compute.googleapis.com/firewall")
jsonPayload.disposition="ALLOWED"
jsonPayload.rule_details.reference:"NOME_DA_REGRA"
```

**Suspeito:** o mesmo endereço, com conexões longas, perto da hora de outro sinal. **Conexão não é login:** porta aberta recebe tentativa
de robô o tempo todo.

### C8. Quem abriu o bucket

```
log_id("cloudaudit.googleapis.com/activity")
resource.type="gcs_bucket"
resource.labels.bucket_name="NOME_DO_BUCKET"
protoPayload.methodName="storage.setIamPermissions"
```

**Suspeito:** `allUsers` ou `allAuthenticatedUsers` posto por quem não devia.

### C9. Mudanças no banco de dados

```
log_id("cloudaudit.googleapis.com/activity")
resource.type="cloudsql_database"
```

**Suspeito:** `update` que ninguém fez, ou `clone` inesperado. Exportação e usuário novo só aparecem com o acesso a dados ligado. Comando
dado dentro do banco não aparece aqui.

### C10. Alguém mexeu nos registros

```
log_id("cloudaudit.googleapis.com/activity")
protoPayload.serviceName="logging.googleapis.com"
protoPayload.methodName=~"ConfigServiceV2\.(Delete|Update|Create)(Sink|Exclusion|Bucket)"
```

**Suspeito:** quase tudo. Quem invade tenta apagar o rastro.

## Fontes

Lidas só por resumo de busca. Abra antes de confiar num nome de campo:
[auditoria](https://docs.cloud.google.com/logging/docs/audit),
[consultas de exemplo](https://docs.cloud.google.com/logging/docs/view/query-library),
[prazos](https://docs.cloud.google.com/logging/quotas),
[IAM](https://docs.cloud.google.com/iam/docs/audit-logging),
[Compute Engine](https://docs.cloud.google.com/compute/docs/logging/audit-logging),
[firewall](https://docs.cloud.google.com/firewall/docs/vpc-log-format),
[Cloud Storage](https://docs.cloud.google.com/storage/docs/audit-logging),
[Cloud SQL](https://docs.cloud.google.com/sql/docs/mysql/audit-logging) e
[Logging](https://docs.cloud.google.com/logging/docs/audit-logging).
