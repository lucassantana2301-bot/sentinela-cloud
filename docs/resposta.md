# Achei algo grave. E agora?

> **Nenhum comando ou busca citada aqui foi rodado numa conta real do Google.** Os nomes de campo das buscas e parte do
> comportamento descrito vieram de resumo de busca da documentação, em 22/12/2026. Rode um comando por vez, no Cloud Shell, e leia o
> que ele responde.

Roteiro curto para quem nunca passou por isso. Ele trata do **seu projeto no Google Cloud**. Achou uma falha no próprio Sentinela?
Veja [SECURITY.md](../SECURITY.md).

O painel mostra, em **Conserto pronto**, os comandos de cada falha e, quando muda alguma coisa, a parte **Se há sinal de invasão**.
Se os dois textos discordarem, siga o do painel. As buscas C1 a C10 estão em [deteccao.md](deteccao.md).

## Antes de tudo

1. **Porta aberta não é invasão.** Sem sinal nos registros, conserte com calma. Com sinal, siga o roteiro.
2. **Abra um diário fora do projeto afetado:** hora, o que viu, o que fez, quem autorizou.
3. **Ordem: anotar, conter, consertar.** Se o estrago está acontecendo agora, contenha primeiro.
4. **Não apague nada no começo.** Desativar tem volta. Apagar, não.
5. **Numa empresa, avise antes de agir:** o dono do sistema, a segurança e, se pode haver dado pessoal, o jurídico. Quem decide se é
   preciso comunicar alguém são eles, e pode haver prazo. Este texto não é conselho jurídico.
6. **Desconfie da sua própria conta.** Há ações no seu nome que você não fez? Troque a senha e encerre as outras sessões, de um
   computador confiável.
7. **Usa Terraform?** Feche primeiro pelo gcloud e leve a mudança ao Terraform em seguida, senão a próxima aplicação reabre a porta.
8. **Não use os passos de desfazer do conserto pronto.** Eles devolvem o acesso.

Guarde logo a prova básica. Troque a data: sem ela, o comando traz só o último dia.

```bash
gcloud projects get-iam-policy ID_DO_PROJETO --format=json > politica-antes.json
gcloud logging read 'log_id("cloudaudit.googleapis.com/activity") AND timestamp>="AAAA-MM-DDT00:00:00Z"' --project=ID_DO_PROJETO --format=json > atividade.json
```

Esses arquivos têm e-mails e endereços. Guarde em lugar restrito, nunca no repositório.

## 1. Chave de conta de serviço vazada (SEN-IAM-004)

1. **Anote** o último uso, com a C3, antes de desativar.
2. **Contenha.** Desative a chave **e a conta de serviço**: só a chave não basta, porque o acesso temporário já emitido continua
   valendo até vencer. Isso para tudo o que usa a conta.

   ```bash
   gcloud iam service-accounts keys disable ID_DA_CHAVE --iam-account=EMAIL_DA_CONTA --project=ID_DO_PROJETO
   gcloud iam service-accounts disable EMAIL_DA_CONTA --project=ID_DO_PROJETO
   ```

3. **Investigue** o que ela criou: C1, C2 e C5.
4. **Conserte.** Desfaça o que ela criou e troque a chave por identidade sem chave. Se ela foi para um repositório, apagar o arquivo não
   resolve: ele continua no histórico. Só apague a chave no fim da investigação.

## 2. Pessoa ou conta desconhecida com poder (SEN-IAM-002, 003 e 005)

1. **Descubra quem deu** o acesso, com a C1, e pergunte por outro canal, como telefone. Pode ser um colega novo.
2. **Confira se alguém de confiança tem Owner.** Nunca retire o último: ninguém mais administraria o projeto.
3. **Contenha.** Ninguém reconhece? Retire agora, **sem dar outro papel no lugar**. O conserto normal manda dar primeiro um papel
   específico: pule esse passo.

   ```bash
   gcloud projects remove-iam-policy-binding ID_DO_PROJETO --member=MEMBRO_DO_IAM --role=PAPEL_ATUAL
   ```

4. **Investigue** com C2, C3, C5, C6 e C10. Quem teve esse poder pode ter criado outras entradas: confira as chaves de **todas** as
   contas de serviço. Quem deu o acesso também está sob suspeita.
5. **Confira a pasta e a organização** no console. O Sentinela não vê papel herdado.

## 3. Máquina exposta (SEN-NET-001, 002 e 004, SEN-VM-001 e 003)

1. **Não entre nela e não desligue.** Desligar apaga a memória, que é prova.
2. **Anote e feche** a regra de firewall, como no conserto. **Quem já está conectado continua dentro.**
3. Sem nenhum sinal de invasão, pare aqui. Com sinal, **copie cada disco** antes de mexer na máquina. O espaço é cobrado.

   ```bash
   gcloud compute instances describe NOME_DA_MAQUINA --zone=ZONA_DA_MAQUINA --project=ID_DO_PROJETO > maquina.yaml
   gcloud compute snapshots create NOME_DA_COPIA --source-disk=NOME_DO_DISCO --source-disk-zone=ZONA_DA_MAQUINA --project=ID_DO_PROJETO
   ```

4. **Contenha.** Suspender para tudo e guarda a memória, mas não funciona em toda máquina e segue cobrando. Leia o aviso do gcloud.

   ```bash
   gcloud compute instances suspend NOME_DA_MAQUINA --zone=ZONA_DA_MAQUINA --project=ID_DO_PROJETO
   ```

   A credencial da conta da máquina pode ter sido copiada: desative a conta, como na situação 1.
5. **Conserte.** Não religue nem limpe a máquina: monte outra, a partir de algo confiável, sem IP público e com conta própria. Troque
   toda senha e chave que estava nela.

## 4. Bucket público (SEN-STO-001)

1. Era para ser público, como um site, e só tem arquivo público? Não é incidente.
2. **Anote** quem tinha acesso e o que havia dentro.

   ```bash
   gcloud storage buckets get-iam-policy gs://NOME_DO_BUCKET --format=json > bucket-antes.json
   gcloud storage ls -r -l gs://NOME_DO_BUCKET > lista.txt
   ```

3. **Contenha**, como no conserto. Pode levar até 10 minutos para valer, e cópias em cache podem seguir abertas por mais um tempo.
4. **Considere que o que estava público já foi copiado.** O download anônimo não fica na auditoria. A C8 mostra só quando abriu.
5. **Conserte.** Troque senhas e chaves que estavam nos arquivos. Se estranhos podiam gravar ou apagar, compare com uma cópia boa e veja
   logo o que ainda dá para recuperar.

## 5. Banco aberto para a internet (SEN-SQL-001)

1. **Anote** as redes e os usuários, e faça uma cópia. O espaço é cobrado.

   ```bash
   gcloud sql instances describe NOME_DO_BANCO --project=ID_DO_PROJETO > banco.yaml
   gcloud sql users list --instance=NOME_DO_BANCO --project=ID_DO_PROJETO > usuarios.txt
   gcloud sql backups create --instance=NOME_DO_BANCO --project=ID_DO_PROJETO
   ```

2. **Contenha.** Feche a rede, como no conserto. **Quem já está conectado continua no banco até ele reiniciar.**
3. Com sinal de invasão, **troque as senhas primeiro e só então reinicie**, sabendo que ele sai do ar por alguns instantes. Troque
   também a senha usada pela aplicação, para ela voltar.

   ```bash
   gcloud sql instances restart NOME_DO_BANCO --project=ID_DO_PROJETO
   ```

4. **Investigue** com a C9. Sem o registro de conexões ligado, talvez não dê para saber quem entrou. Escreva isso no diário.
5. **Conserte.** Não apague o banco: as cópias podem ir junto. Dado alterado se recupera de uma cópia anterior, numa instância nova.

## Depois

- Varra de novo. **Varredura limpa quer dizer porta fechada, não invasor fora.** Quem ajuda com a segunda parte são C1, C2 e C3 sem
  novidade.
- Repita C1, C2 e C5 no dia seguinte e uma semana depois.
- Feche o diário: quando começou, como entrou, o que foi atingido e **o que não dá para saber**.
- **Peça ajuda** ao suporte do Google Cloud e a um profissional se houver dado pessoal exposto, pedido de resgate, perda do último
  Owner ou um sinal que volta depois do conserto.

## Fontes

Lidas só por resumo de busca: [credenciais comprometidas](https://docs.cloud.google.com/docs/security/compromised-credentials),
[prevenção de acesso público](https://docs.cloud.google.com/storage/docs/public-access-prevention),
[suspender uma máquina](https://docs.cloud.google.com/compute/docs/instances/suspend-resume-instance),
[apagar uma instância](https://docs.cloud.google.com/sql/docs/mysql/delete-instance) e
[redes autorizadas](https://docs.cloud.google.com/sql/docs/mysql/authorize-networks). Não entrar na máquina, montar outra em vez de
limpar e repetir as buscas depois vêm da prática comum da área, sem fonte conferida.
