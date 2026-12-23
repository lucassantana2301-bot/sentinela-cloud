# Laboratório de permissões

Um projeto vazio do Google Cloud com permissões erradas de propósito, para ver o Sentinela achar falhas de
verdade. Não cria máquina, disco, rede, IP, bucket nem banco.

- **Não custa nada.** Só usa contas de serviço e permissões, que não têm preço, num projeto sem faturamento.
- **Não expõe nada.** As contas criadas não têm chave e não rodam em lugar nenhum. Nada é aberto ao público.
- **Dá para desfazer.** Um script remove tudo o que o outro criou, e no fim você apaga o projeto.

> Os scripts foram testados só com um `gcloud` simulado, sem conta real. Na primeira vez, leia cada mensagem.

## Passo a passo

Use o [Cloud Shell](https://shell.cloud.google.com), que já tem o `gcloud` e a sua conta. Rode na pasta do Sentinela,
depois de `npm ci` e `npm run build`.

1. **Crie um projeto só para isso.** O ID precisa ser único no mundo: troque os números.

   ```bash
   export LAB=sentinela-lab-48213
   gcloud projects create "$LAB" --labels=laboratorio=sentinela
   ```

   Crie por aqui, e não pelo site: assim o projeto nasce sem conta de cobrança ligada a ele. O rótulo
   `laboratorio=sentinela` é o que autoriza os scripts. **Nunca ponha esse rótulo num projeto que você usa.**

2. **Ative as APIs.** Todas são gratuitas.

   ```bash
   gcloud services enable iam.googleapis.com cloudresourcemanager.googleapis.com \
     cloudasset.googleapis.com cloudbilling.googleapis.com --project="$LAB"
   ```

3. **Monte.** O script pede o ID de novo antes de mexer em qualquer coisa.

   ```bash
   bash lab/criar.sh "$LAB"
   ```

   Tem que aparecer `Faturamento: desligado`. Se avisar que está ligado, pare e use um projeto novo.

4. **Varra** depois de uns 5 minutos, porque o inventário do Google demora a atualizar.

   ```bash
   mkdir -p resultados
   GOOGLE_CLOUD_QUOTA_PROJECT="$LAB" npm run -s sentinela -- varrer --projeto "$LAB"
   GOOGLE_CLOUD_QUOTA_PROJECT="$LAB" npm run -s sentinela -- varrer --projeto "$LAB" --formato json --saida resultados/lab.json
   ```

5. **Desfaça** e apague o projeto. Rode o `desfazer.sh` quantas vezes precisar, mesmo se a montagem parou no meio.

   ```bash
   bash lab/desfazer.sh "$LAB"
   gcloud projects delete "$LAB"
   ```

`bash lab/conferir.sh "$LAB"` mostra a situação a qualquer momento, e só lê.

## O que deve aparecer

| Conta criada | Papel no projeto | Sentinela |
|---|---|---|
| `sentinela-lab-editor` | Editor | SEN-IAM-003, alta |
| `sentinela-lab-imita` | Criador de token | SEN-IAM-005, alta |
| `sentinela-lab-imita` | Usuário da conta de serviço | SEN-IAM-005, alta |
| `sentinela-lab-admin-iam` | Administrador de IAM do projeto | SEN-IAM-003, alta: quem tem esse papel pode dar Owner a si mesmo |
| `sentinela-lab-correta` | Navegador | Nada, e está certo. Serve para ver se há alarme falso |

Mais dois achados que todo projeto novo tem, sem o script criar nada:

- **SEN-IAM-002**, baixa: você é a única pessoa Owner. É normal. **Não remova o seu acesso.** Com mais alguém como Owner, vira alta.
- **SEN-LOG-001**, média: o registro de acesso a dados vem desligado.

São **6 achados** e nenhum caminho de ataque, se você for a única pessoa no projeto.

Para ver uma correção funcionar, tire o papel de uma conta e varra de novo uns minutos depois. Um dos dois SEN-IAM-003 some:

```bash
gcloud projects remove-iam-policy-binding "$LAB" --role=roles/editor --all \
  --member="serviceAccount:sentinela-lab-editor@$LAB.iam.gserviceaccount.com"
```

## Quais das 20 regras entram

Entram 4: SEN-IAM-002, SEN-IAM-003, SEN-IAM-005 e SEN-LOG-001. As outras 16 ficam fora:

| Regra | Por que fica fora |
|---|---|
| SEN-IAM-001 | O Google recusa: um projeto [não aceita `allUsers` nem `allAuthenticatedUsers`](https://docs.cloud.google.com/resource-manager/reference/rest/v3/projects/setIamPolicy). |
| SEN-IAM-004 | Exige uma chave com mais de 90 dias. O laboratório nunca cria chave, e não achamos fonte que confirme um jeito de simular a idade. |
| SEN-NET-001, 002, 004, 005 | A regra de firewall [não tem preço](https://cloud.google.com/firewall/pricing), mas faz parte do Compute Engine, um serviço pago. Usá-lo exige ligar uma conta de cobrança, e aí some a garantia de custo zero. |
| SEN-NET-003 e SEN-VM-001, 002, 003 | Precisam de máquina virtual. [IP público é cobrado](https://cloud.google.com/vpc/pricing). |
| SEN-STO-001, 002, 003 | O Cloud Storage é pago, com uma [cota grátis limitada](https://cloud.google.com/storage/pricing). Bucket público também abriria algo de verdade para a internet. |
| SEN-SQL-001, 002, 003 | O Cloud SQL [cobra pela instância](https://cloud.google.com/sql/pricing). |

O laboratório prova então as regras de permissão e de registro. Rede, máquinas, buckets e bancos continuam provados
só por testes automáticos.

## Por que é grátis

Páginas consultadas em 22/12/2026. As de preço não mostram data de atualização: confira de novo antes de usar.

| O que se usa | O que o Google diz |
|---|---|
| Contas de serviço e permissões | ["All use of Identity and Access Management API is free of charge"](https://cloud.google.com/iam/pricing) |
| Projeto, rótulo e política | ["All use of the Cloud Resource Manager API and Cloud Asset API are free of charge"](https://cloud.google.com/resource-manager/pricing). Tags podem gerar cobrança; aqui se usa rótulo, que é outra coisa |
| Inventário que o Sentinela lê | ["All use of Cloud Asset Inventory is free of charge"](https://cloud.google.com/asset-inventory/pricing) |
| Ativar APIs | ["Service Usage is currently free of charge"](https://cloud.google.com/service-usage/pricing) |

A trava mais forte é outra: sem conta de cobrança ativa, o projeto
["cannot use paid services"](https://docs.cloud.google.com/billing/docs/reference/rest/v1/ProjectBillingInfo).
E o projeto criado por comando
[não nasce ligado a uma](https://docs.cloud.google.com/resource-manager/reference/rest/v1/projects/create).
Os textos dessas duas e o do `allUsers` foram lidos na descrição oficial das APIs que vem no Google Cloud CLI 570.0.0.

## Cuidados

- Enquanto o laboratório existir, não ponha mais nada no projeto e não dê acesso a ninguém.
- Não crie chave para as contas do laboratório. Com uma chave, a permissão errada vira risco de verdade.
- Se um script recusar por falta do rótulo num projeto que é mesmo o laboratório, ponha o rótulo no site do Google Cloud,
  em **IAM e administrador > Rótulos**.
- A pasta `resultados/` não vai para o Git. Não publique o conteúdo dela: tem o seu e-mail e o ID do projeto.
- Se o projeto fizer parte de uma organização, uma regra dela pode bloquear a montagem. Desfaça e use uma conta pessoal.

## Comparação com o Prowler

O [Prowler](https://github.com/prowler-cloud/prowler) é um scanner de código aberto, bem mais maduro. Compare os dois no
mesmo laboratório, no mesmo dia, sem mudar nada entre uma varredura e outra. Ele precisa do Python 3.10 a 3.13. A versão é fixa de
propósito: ele roda com a sua credencial, e você sabe o que instalou.

```bash
python3 -m venv ~/prowler && ~/prowler/bin/pip install prowler==5.55.0
GOOGLE_CLOUD_QUOTA_PROJECT="$LAB" ~/prowler/bin/prowler gcp --project-ids "$LAB" --services iam --output-directory resultados/prowler
```

Use a sua própria conta, sem criar chave. A documentação do Prowler sugere um arquivo de chave como opção; aqui não.

### O que esperar

É uma previsão, não um resultado: rodamos a lógica dos dois sobre uma cópia simulada deste laboratório, com o Prowler
5.56.0 em desenvolvimento ([versão `12cff74`](https://github.com/prowler-cloud/prowler/tree/12cff743e8bf779d25098d0263caeccd5f9b6d5a/prowler/providers/gcp/services/iam), 21/12/2026).
A versão publicada que o comando acima instala, a 5.55.0, é um pouco anterior e pode dar outro resultado.
Preencha as duas últimas colunas com o que aparecer de verdade.

| Situação | Sentinela (previsto) | Prowler (previsto) | Sentinela (real) | Prowler (real) |
|---|---|---|---|---|
| Conta de serviço com Editor | Acha | Acha: `iam_sa_no_administrative_privileges` | | |
| Criador de token no projeto | Acha | Acha: `iam_no_service_roles_at_project_level` | | |
| Usuário da conta de serviço no projeto | Acha | Acha em duas verificações, com `iam_role_sa_enforce_separation_of_duties` | | |
| Conta que administra o IAM | Acha | Acha: `iam_sa_no_administrative_privileges` | | |
| Pessoa com Owner | Acha | Não acha | | |
| Registro de acesso a dados desligado | Acha | Acha: `iam_audit_logs_enabled` | | |
| Contas de serviço sem uso | Não verifica | Acha: `iam_service_account_unused`, nas 4 contas, inclusive na correta | | |

### O que o Prowler faz melhor

- **Cobertura.** Tem 118 verificações para o Google Cloud, contra 20 do Sentinela, e atende várias outras nuvens.
- **Administrador de um serviço só.** Para conta de serviço, pega qualquer papel com "admin" no nome. O Sentinela só acusa os que
  controlam o projeto inteiro ou agem por outra conta.
- **Uso real.** Consulta as métricas para achar conta e chave que ninguém usa.
- **Normas.** Já vem com CIS, ISO 27001, PCI, SOC 2 e outras. O Sentinela liga achados ao NIST e à LGPD.
- **Várias contas.** Varre muitos projetos de uma vez; o Sentinela olha um.
- **Confiança.** É usado e revisado por muita gente há anos. O Sentinela é novo.

### Onde o Sentinela pode ajudar

- Explica o achado e a correção em português, para quem está começando.
- Mostra pessoa com Owner ou Editor, o que o Prowler não fez nesta simulação.
- No registro de acesso a dados, exige leitura e gravação em todos os serviços. O Prowler aprova o projeto que tiver
  qualquer configuração de auditoria.
- Mostra menos itens. Rodando o Prowler inteiro, sem `--services iam`, espere também cerca de 10 falhas de alertas e
  exportação de registros. São recomendações válidas, mas não foram plantadas aqui.

### Para a comparação ser justa

1. Anote a versão de cada um e o horário das varreduras.
2. Compare situações, não totais: os dois contam de jeitos diferentes, e mais achados não quer dizer melhor.
3. Registre o que cada um deixou passar. O que o Sentinela sabidamente não vê está em [docs/limites.md](../docs/limites.md).
4. Não conclua sobre rede, máquinas, buckets e bancos. Este laboratório não os testa.
