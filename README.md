# Sentinela Cloud

Encontra configurações perigosas num projeto do Google Cloud e explica, em português, o que corrigir primeiro.
O código só faz consultas: não altera nada no projeto verificado.

É para quem cuida de um projeto pequeno, ou está começando em segurança, e quer entender cada falha antes de mexer.

> **Em conta real, só um teste até agora.** Em 23/12/2026 a varredura rodou do começo ao fim num projeto real do Google quase vazio.
> Máquinas, redes, buckets e bancos só foram testados com respostas montadas à mão. Veja os [limites](#limites).

**[Teste no navegador, sem instalar nada](https://lucassantana2301-bot.github.io/sentinela-cloud/)**: a demonstração usa uma loja inventada.

[![Painel do Sentinela com a loja de demonstração: a nota, as falhas por gravidade e, em 3D sobre as nuvens, um caminho da internet até o projeto](docs/imagens/painel.jpg)](https://lucassantana2301-bot.github.io/sentinela-cloud/)

## Ver a demonstração

Sem conta na nuvem e sem custo. A loja é inventada.
Precisa do [Node.js](https://nodejs.org): use a versão LTS atual. A mínima é a 22.12, que mostra avisos que você pode ignorar.

```bash
git clone https://github.com/lucassantana2301-bot/sentinela-cloud.git
cd sentinela-cloud
npm ci
npm run build
npm run sentinela -- varrer --demo
```

Apareceu `MODULE_NOT_FOUND`? Faltou o `npm run build`.

Um trecho do que aparece:

```text
12 achado(s): 2 crítica, 2 alta, 5 média, 3 baixa
Pontuação: 17 de 100 · Caminhos de ataque: 4

[ALTA] Porta de administração aberta para a internet (SEN-NET-002)
  Recurso:  libera-ssh (global)
  Achado:   Computadores da internet podem tentar entrar por: SSH (22).
  Corrigir: Primeiro, libere a porta só para 35.235.240.0/20: é o Identity-Aware
            Proxy, que confere a sua conta Google antes de deixar entrar. Teste
            o acesso e só então feche a porta para a internet.
  Nível básico · NIST SC-7, CM-7 · LGPD Art. 46
```

A pontuação é um critério próprio. Serve para comparar o projeto com ele mesmo.

**No navegador:** rode `npm run web` e abra http://localhost:3000. O painel mostra a mesma loja depois de alguns consertos,
por isso a nota é outra. Para parar, use Ctrl+C. O mapa abre em 3D; em **Ver em 2D** ele vira um desenho simples, que também aparece
sozinho quando o navegador não tem WebGL.

**Todas as opções:** `npm run sentinela -- --ajuda`. Peça a ajuda sozinha: junto de outra opção, nada é verificado e o comando sai
com código 2.

## As 20 regras

| Regra | O que acusa | Gravidade |
|---|---|---|
| **Identidade** | | |
| SEN-IAM-001 | Acesso ao projeto dado a qualquer pessoa (veja a nota) | Crítica |
| SEN-IAM-002 | Pessoa ou grupo com controle amplo do projeto | Alta |
| SEN-IAM-003 | Conta de serviço com controle amplo do projeto | Alta |
| SEN-IAM-004 | Chave de conta de serviço antiga | Média |
| SEN-IAM-005 | Permissão para agir como qualquer conta de serviço | Alta |
| **Rede** | | |
| SEN-NET-001 | Firewall libera todas as portas para a internet | Crítica |
| SEN-NET-002 | Porta de administração aberta para a internet | Alta |
| SEN-NET-003 | Máquina virtual com IP público | Média |
| SEN-NET-004 | Porta de banco de dados aberta para a internet | Alta |
| SEN-NET-005 | Firewall aberto à internet sem guardar registro | Baixa |
| **Máquinas** | | |
| SEN-VM-001 | Máquina com a identidade padrão, sem restrição | Média |
| SEN-VM-002 | Acesso de emergência (porta serial) ligado | Média |
| SEN-VM-003 | Máquina sem inicialização segura | Baixa |
| **Dados** | | |
| SEN-STO-001 | Armazenamento (bucket) aberto a qualquer pessoa | Crítica |
| SEN-STO-002 | Bucket sem trava própria contra acesso público | Baixa |
| SEN-STO-003 | Bucket com permissão por arquivo | Média |
| SEN-SQL-001 | Banco de dados aceita conexão de qualquer lugar | Crítica |
| SEN-SQL-002 | Banco de dados aceita conexão sem criptografia | Média |
| SEN-SQL-003 | Banco de dados sem backup automático | Média |
| **Registro** | | |
| SEN-LOG-001 | Registro de acesso a dados incompleto | Média |

**Nota:** a SEN-IAM-001 tende a não disparar num projeto real, porque o próprio Google recusa esse tipo de acesso.

Conta de serviço é a identidade de um programa. Cada achado cita controles do NIST SP 800-53 e artigos da LGPD ligados ao
assunto. É orientação técnica, não parecer jurídico.

## Caminhos de ataque

Falhas que parecem pequenas podem se somar. O Sentinela liga uma à outra e mostra por onde alguém iria da internet até os
dados ou o controle do projeto. Um dos caminhos da demonstração:

```text
Internet → firewall libera-ssh → máquina vm-site → identidade da máquina → projeto loja-exemplo-demo
```

Cada caminho traz as correções que o fecham ou encurtam. Ele mostra o que a configuração permite, não uma invasão.

## Avisos no celular

O vigia verifica o projeto de tempos em tempos e avisa quando algo grave surge ou é corrigido. Veja em cerca de 16 segundos,
só na tela:

```bash
npm run sentinela -- vigiar --demo
```

Para receber no celular, use o [ntfy](https://ntfy.sh) ou o Telegram. Este comando sorteia um tópico do ntfy, que é o canal
dos avisos, e mostra os passos:

```bash
npm run sentinela -- novo-topico
```

Com `vigiar --demo --avisar ntfy`, chegam quatro avisos: o começo, uma falha nova, dois caminhos de ataque e o conserto.

Depois, num projeto seu:

```bash
npm run sentinela -- vigiar --projeto SEU_PROJETO --avisar ntfy
```

- O aviso leva contagens, gravidade, pontuação e título das regras. Não leva nome de projeto, recurso ou pessoa, nem IP.
- O tópico funciona como senha: quem souber o nome lê os avisos e pode publicar um falso. Não divulgue.
- O vigia só funciona com o computador ligado e o terminal aberto. Se ele parar, ninguém avisa.

## Varrer um projeto de verdade

Varra só projetos seus ou com autorização de quem responde por eles.

> **O código só lê, mas a sua credencial pode mais.** Se você é Owner (dono), o programa roda com um acesso que também
> altera e apaga. Prefira uma conta só com os papéis de leitura abaixo. Nunca crie chave JSON para isso.

**Permissão mínima:** `roles/cloudasset.viewer`, `roles/iam.securityReviewer` e `roles/serviceusage.serviceUsageConsumer`,
no projeto verificado.

O caminho mais simples é o [Cloud Shell](https://shell.cloud.google.com), que já tem a sua credencial. Baixe e monte o
Sentinela como na demonstração. Depois:

```bash
export PROJETO=SEU_PROJETO
gcloud services enable cloudasset.googleapis.com cloudresourcemanager.googleapis.com --project "$PROJETO"
GOOGLE_CLOUD_QUOTA_PROJECT="$PROJETO" npm run sentinela -- varrer --projeto "$PROJETO"
```

A segunda linha ativa duas APIs de consulta. Essa mudança quem faz é você, não o Sentinela.

<details>
<summary><b>No seu computador</b></summary>

Precisa do [gcloud](https://cloud.google.com/sdk/docs/install).

```bash
export PROJETO=SEU_PROJETO
gcloud auth application-default login
gcloud auth application-default set-quota-project "$PROJETO"
gcloud services enable cloudasset.googleapis.com cloudresourcemanager.googleapis.com --project "$PROJETO"
npm run sentinela -- varrer --projeto "$PROJETO"
```

Ao terminar, `gcloud auth application-default revoke` apaga essa credencial do computador.

</details>

<details>
<summary><b>Com uma conta só de leitura</b>, mais seguro</summary>

Cria uma conta de serviço com os três papéis e deixa a sua conta agir por ela, sem chave. Quem cria precisa administrar o
projeto. Rode no lugar do `login` acima e ative também as duas APIs de consulta.

```bash
export PROJETO=SEU_PROJETO
export LEITURA="sentinela-leitura@$PROJETO.iam.gserviceaccount.com"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com --project "$PROJETO"
gcloud iam service-accounts create sentinela-leitura --project "$PROJETO"
for PAPEL in cloudasset.viewer iam.securityReviewer serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$PROJETO" --member="serviceAccount:$LEITURA" --role="roles/$PAPEL" --condition=None
done
gcloud iam service-accounts add-iam-policy-binding "$LEITURA" --project "$PROJETO" \
  --member="user:$(gcloud config get-value account)" --role=roles/iam.serviceAccountTokenCreator
gcloud auth application-default login --impersonate-service-account="$LEITURA"
```

A permissão nova pode levar alguns minutos para valer.

</details>

**Para ver no painel,** grave a varredura num arquivo e use **Abrir minha varredura**:

```bash
mkdir -p resultados
npm run -s sentinela -- varrer --projeto SEU_PROJETO --formato json --saida resultados/hoje.json
```

A pasta `resultados/` fica fora do Git. O Sentinela não grava por cima de arquivo existente: na próxima vez, use outro nome.
Abra vários arquivos do mesmo projeto juntos para ver a evolução.

## AWS (experimental)

> **Não foi testado numa conta real da AWS.** Nem a varredura, nem os consertos. Veja os [limites da AWS](docs/limites.md#aws-experimental).

A mesma loja inventada, com os erros da AWS. Sem conta e sem custo:

```bash
npm run sentinela -- varrer --aws --demo
```

No painel, escolha **AWS** no alto da página.

Numa conta sua, crie um papel ou um conjunto de permissões só com a política gerenciada `SecurityAudit`, que lê configuração e não lê os
seus arquivos. Entre com ele, por exemplo com `aws configure sso`, e rode:

```bash
npm run sentinela -- varrer --aws --perfil NOME_DO_PERFIL
```

- Lê todas as regiões ligadas. Com `--regiao sa-east-1,us-east-1`, só essas: as outras aparecem como não verificadas.
- São 18 regras: 9 iguais às do Google Cloud e 9 próprias, como usuário raiz sem verificação em duas etapas e máquina sem IMDSv2.
  Veja todas com `npm run sentinela -- regras --aws`.
- **Não calcula tudo.** Condição, limite de permissão e regra da organização (SCP) podem mudar o resultado. O que ele não consegue decidir sai
  como "não avaliada", reprova o `--falhar-em`, e isso não quer dizer seguro.
- Não usa serviço pago. Só as consultas ao S3 são cobradas, por pedido: uma fração de centavo de dólar.
- O vigia ainda não cobre a AWS.

## Usar num pipeline

Use sempre `--falhar-em` **e** `--saida resultados/...`. Sem `--saida`, o relatório inteiro vai para o log, com e-mails, nome
do projeto e IPs. Em repositório público, qualquer pessoa pode ler esse log.

```bash
mkdir -p resultados
npm run -s sentinela -- varrer --projeto "$PROJETO" --falhar-em alta --formato json --saida resultados/varredura.json
```

- O comando sai com código 1 se houver falha ou caminho de ataque de gravidade alta ou crítica, ou recurso que não deu para
  ler. Sem `--falhar-em`, ele sai com 0 mesmo encontrando falhas.
- Guarde o nome do projeto como segredo do pipeline e mantenha o `-s`: sem ele, o npm escreve o comando inteiro no log.
- Mensagens de erro e avisos de leitura ainda podem citar o projeto ou um recurso. Prefira um pipeline privado.
- Não publique o arquivo gerado como anexo do pipeline.

## Histórico no BigQuery

Opcional. Cada varredura vira uma linha, e dá para acompanhar a evolução com SQL. Rode no Cloud Shell, no macOS ou no Linux:

```bash
export PROJETO=SEU_PROJETO
mkdir -p resultados
npm run -s sentinela -- varrer --projeto "$PROJETO" --formato ndjson --saida resultados/varredura.ndjson
bq --project_id="$PROJETO" --location=US mk --dataset sentinela
bq --project_id="$PROJETO" load --source_format=NEWLINE_DELIMITED_JSON sentinela.varreduras resultados/varredura.ndjson bigquery/varreduras.schema.json
bq --project_id="$PROJETO" query --use_legacy_sql=false < bigquery/views.sql
```

`US` guarda os dados nos Estados Unidos. Para guardar no Brasil, use `southamerica-east1`. Não dá para mudar depois.

As [análises prontas](bigquery/analises/README.md) respondem perguntas como "quanto tempo levamos para corrigir?". Há também
um [roteiro para montar um painel no Data Studio](bigquery/analises/looker-studio.md).

**Prazo:** no BigQuery sem faturamento (sandbox), as tabelas somem em 60 dias. Com faturamento, ficam até você apagar. A
tabela tem e-mails de pessoas: escolha um prazo e dê acesso a pouca gente.

**Para apagar a tabela com todo o histórico:**

```bash
bq --project_id="$PROJETO" rm -t sentinela.varreduras
```

O Google ainda permite recuperar a tabela por alguns dias. Apague também os arquivos em `resultados/`.

## Privacidade

- O Sentinela roda no seu computador e não tem servidor próprio. Quem mantém o projeto não recebe a sua varredura.
- O resultado tem e-mails, nomes de recursos e IPs públicos, e mostra onde o projeto está frágil. Trate como documento
  reservado.
- Ele vai para a tela ou para o arquivo que você pedir. Só chega ao BigQuery se você carregar.
- O painel lê o arquivo dentro do navegador e não o envia.
- Os avisos são opcionais e passam pelo ntfy ou pelo Telegram, que veem o IP do computador que envia.
- Com avisos ligados, o vigia guarda no seu computador o que o celular já sabe, com nomes e e-mails trocados por códigos. No
  Linux e no macOS, fica em `~/.local/state/sentinela`. Pode apagar.
- Nada é apagado sozinho. Vai usar numa empresa? Fale antes com quem cuida de privacidade.

## Limites

**Um relatório sem falhas não prova que o projeto está seguro.**

- **Pouca prova em conta real.** A varredura rodou uma vez, num projeto quase vazio. Os comandos de conserto e as consultas do
  BigQuery, nunca.
- **Um projeto por vez.** Fora do Google Cloud, só a AWS, em fase experimental. Papéis herdados de pasta ou organização não aparecem.
- **Alguns serviços.** Lê permissões do projeto, máquinas virtuais, firewall da VPC, buckets, Cloud SQL e chaves de conta de
  serviço. Cloud Run, GKE, BigQuery e os demais ficam de fora.
- **Administrador de um serviço só.** Quem administra, por exemplo, todo o Cloud Storage não é acusado. Papel personalizado gera
  aviso, não achado.
- **Só configuração.** Não procura programa desatualizado nem senha fraca, e não tenta invadir nada.
- **O inventário do Google atrasa.** Uma mudança pode levar de minutos a dias para aparecer. Corrigiu agora? Confira no
  console.

A lista completa está em [docs/limites.md](docs/limites.md).

## Laboratório

**Grátis:** o [laboratório de permissões](lab/README.md) cria, num projeto vazio e sem faturamento, permissões erradas de
propósito. Não cria máquina, rede nem bucket. No fim, o roteiro desfaz tudo e apaga o projeto.

**Pode custar dinheiro:** `infra/demo` usa Terraform para criar também rede, máquina com IP público e bucket aberto. Precisa de
faturamento ligado, e **máquina, disco e IP podem gerar cobrança**. Use um projeto novo, vazio e só para isso.

```bash
export TESTE=ID_DO_PROJETO_DE_TESTE
terraform -chdir=infra/demo init
terraform -chdir=infra/demo apply -var project_id="$TESTE" -var confirm_vulnerable=true
```

Varra e, ao terminar, no mesmo dia, destrua os recursos e apague o projeto. Confira o ID antes: o último comando apaga o
projeto inteiro.

```bash
terraform -chdir=infra/demo destroy -var project_id="$TESTE" -var confirm_vulnerable=true
gcloud projects delete "$TESTE"
```

## Como o projeto é verificado

```bash
npm run check
```

Confere tipos, estilo do código, testes e se cada requisito aponta para código e teste, ou para uma lacuna escrita.

O repositório também traz fluxos do GitHub para testar o painel num navegador, procurar segredos, conferir dependências e
estragar o código de propósito, para ver se algum teste percebe.

Para ir mais fundo: [arquitetura](docs/arquitetura.md), [decisões](docs/adr/README.md),
[modelo de ameaças](docs/modelo-de-ameacas.md), [como o Sentinela pode falhar](docs/fmea.md),
[as regras e o MITRE ATT&CK](docs/mitre.md) e [o que ainda falta](docs/rastreabilidade.md).

Achou algo grave no seu projeto? Veja [o que procurar nos registros](docs/deteccao.md) e [o que fazer](docs/resposta.md).

Quer ajudar? Veja [CONTRIBUTING.md](CONTRIBUTING.md). Achou uma falha de segurança? Veja [SECURITY.md](SECURITY.md).

## Licença

[Apache-2.0](LICENSE).

Construí com ajuda de IA (Claude Code).
