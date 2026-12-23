# O que o Sentinela não vê

"Nenhum achado" vale só para as regras verificadas, e só para o que o Sentinela lê. Esta página diz o que fica de fora,
para o silêncio não parecer segurança.

O Sentinela mostra portas abertas, não invasões. Para saber se alguém entrou, veja [deteccao.md](deteccao.md).

**Pendente** marca o que ele deveria fazer e ainda não faz; a lista completa está em [rastreabilidade.md](rastreabilidade.md). O resto
é limite conhecido, sem data para mudar.

## O que ele lê

Até a seção da AWS, esta página trata do Google Cloud.

Um projeto por vez. Projeto antigo ligado a domínio, com ID como `example.com:minha-loja`, é recusado: não confirmamos que as
consultas aceitam esse formato. No projeto, ele lê só isto:

- a política de acesso do projeto e a de cada bucket;
- máquina virtual, regra de firewall da VPC, bucket, banco do Cloud SQL e chave de conta de serviço.

O resto não é lido **nem gera aviso**. Um conjunto de dados público no BigQuery, um serviço aberto no Cloud Run ou um
cluster exposto no GKE não aparecem.

## Quem tem acesso

- **Papel herdado.** O que foi dado na organização ou na pasta vale no projeto, mas não aparece aqui. Quando ninguém tem acesso dado
  direto no projeto, o Sentinela avisa que não conseguiu verificar.
- **Grupo.** O achado mostra o grupo, não quem está nele. E o caminho de ataque não percebe que a conta de uma máquina
  ganhou poder por um grupo.
- **Condição de IAM.** Não é lida: um Owner com prazo vencido continua acusado.
- **Política de negação.** Não é lida: um acesso que ela já barra continua acusado.
- **Papel dado direto num recurso.** Quem pode agir como uma conta de serviço específica não aparece. No bucket, só o
  acesso público é acusado.
- **Público no projeto.** A SEN-IAM-001 tende a nunca disparar: pela referência da API, o Google recusa `allUsers` e
  `allAuthenticatedUsers` na política de um projeto.
- **Registro de acesso a dados.** Se foi ligado na organização ou na pasta, o Sentinela acusa falta sem haver.
- **Verificação em duas etapas (MFA).** Fica no Google Workspace.
- **Quem administra um serviço inteiro não é acusado.** Quem tem o papel de administrador do Cloud Storage, do Secret Manager, do
  Compute Engine ou do Deployment Manager pode ler, mudar ou apagar tudo naquele serviço, sem achado. Ele só acusa papéis que
  controlam o projeto inteiro ou que deixam agir por outra conta. No console, confira quem tem papel terminado em `.admin` ou
  `.editor`.
- **Papel personalizado.** O Sentinela não lê o que ele permite. Gera um aviso de "acesso sem avaliação", não um achado. O aviso é por
  papel: dar o mesmo papel a mais uma pessoa **não avisa de novo**.
- **Papel feito para conta interna do Google.** Dado a outra pessoa ou conta, também gera aviso. A exceção é o do Cloud Functions,
  que vira achado.

## Rede

- **Políticas de firewall** da organização, hierárquicas e da rede. Se uma delas bloquear ou liberar antes, o alcance
  real é outro.
- **VPC compartilhada.** As regras ficam em outro projeto. A máquina com IP público aparece, o caminho até ela não.
- **Balanceador de carga.** Máquina sem IP público atrás de um balanceador não entra em caminho de ataque.
- **UDP.** Não conta como entrada. O máximo que uma regra só de UDP gera é o achado de falta de registro.
- **Destino da regra (`destinationRanges`).** Uma regra limitada a um endereço aparece como se valesse para a rede toda.
- **Bloqueio e prioridade.** O achado de firewall não olha nenhum dos dois, e pode acusar porta que outra regra já fecha.
  O caminho de ataque olha.
- **Porta trocada.** SSH ou banco fora da porta padrão passa como porta comum.
- **Quem já está dentro.** Todo caminho começa na internet. Acesso por VPN ou por outro projeto não é considerado.
- **O que conta como internet.** Uma regra é aberta quando as origens somam cerca de 16 milhões de endereços públicos, ou um /8
  inteiro quase todo público, ou um /16 no IPv6. Menos que isso, ou a mesma abertura dividida entre várias regras, não gera achado.
- **Faixa larga de portas.** Ele acusa portas conhecidas por serem perigosas e regras com quase todas as portas. Uma faixa como
  32768-65535 ou 8000-9100 não gera achado de porta, porque portas altas são usadas de propósito com frequência.
- **Bloqueio com destino.** Regra que bloqueia só para alguns endereços de destino não conta como proteção, porque a varredura não
  confere se o destino é a máquina. O caminho pode aparecer mesmo já bloqueado.

## Máquinas, buckets e bancos

- **Dentro da máquina.** Programa desatualizado, senha fraca e arquivo exposto não são verificados.
- **O caminho de ataque é possibilidade.** Mostra o que a configuração permite, não uma invasão. Ninguém testou a senha.
- **Permissão por arquivo (ACL).** Não é lida. A SEN-STO-003 só avisa que o bucket aceita esse tipo de permissão.
- **Caminhos que ele não monta.** De uma máquina para outra, e de uma máquina para um bucket ou banco pelo papel da conta
  dela. Só o controle do projeto inteiro entra no mapa.
- **Escopo menor que o total.** O caminho para na máquina, a menos que o escopo deixe criar outra máquina.
- **Criar recurso com outra conta.** O caminho segue quem pode usar outra conta de serviço e criar máquina. Fazer o mesmo por
  função, contêiner ou outro serviço não é analisado.
- **A simulação pode parecer mais grave do que a próxima varredura.** Fechar a porta perigosa de uma regra que também publica um site
  mantém o caminho como crítico, e a varredura seguinte pode mostrá-lo como alto. Tirar o IP público de uma máquina que publica um
  site também mantém o caminho, porque ele pode continuar por um balanceador.
- **Firewall que mira uma conta de serviço.** A simulação não refaz a conta do firewall quando a conta da máquina muda. Se a regra
  libera, ela pode manter um caminho que já fechou. Se a regra **bloqueia**, trocar a conta tira a máquina do bloqueio e pode abrir uma
  entrada que a simulação **não mostra**. Antes de trocar a conta, veja se alguma regra mira a antiga, e varra de novo depois.
- **Recurso desligado.** Máquina desligada e banco parado contam como ligados.
- **Porta serial ligada para o projeto inteiro.** Só aparece se o Google informar o valor final de cada máquina.

## Tempo e avisos

- **É uma foto.** O que abriu e fechou entre duas varreduras não aparece.
- **O inventário do Google atrasa.** Pode levar horas, e até dias em alguns
  [tipos de recurso](https://docs.cloud.google.com/asset-inventory/docs/asset-types). Uma abertura recente pode ainda não
  aparecer. Mexeu agora? Confira no console.
- **O vigia roda no seu computador.** Desligado, suspenso ou com o terminal fechado, ele não avisa nada, e não há sinal de vida.
- **Quem souber o tópico do ntfy** lê os avisos e pode publicar um falso, igual a um verdadeiro. Não aja só pelo celular: confira
  com uma varredura.
- **Rede que cai e volta em ciclo.** Cada volta pode gerar um aviso de que ele não consegue verificar e outro de que voltou.
- **A memória do vigia** guarda no computador o que o celular já sabe, com nomes trocados por códigos. Quem abrir o arquivo pode
  testar palpites e confirmar um e-mail, e quem puder alterá-lo pode calar um aviso. O que a protege é a permissão do arquivo, não os
  códigos. No Windows, o Sentinela não confere essa permissão.
- **Aviso aceito não é aviso visto.** O Sentinela sabe que o serviço recebeu a mensagem, não que o celular a mostrou.
- **O arquivo de varredura não tem assinatura.** O painel recusa muita coisa que não combina, mas não percebe um achado apagado.
  Abra só o que você gerou.
- **BigQuery.** A linha exportada leva achados e avisos de leitura, mas não os caminhos de ataque.
- **Pendente (REQ-HON-04):** as views do BigQuery separam o que não foi lido do que foi corrigido, mas isso não tem teste automático.

## AWS (experimental)

O suporte à AWS **nunca foi testado numa conta real**. Os testes usam respostas montadas à mão, no formato que o SDK oficial lê. Os
comandos de conserto também não foram executados: só conferimos que as operações e as opções existem no SDK.

### O que ele lê

Uma conta por vez, a da credencial, só nas regiões comerciais. Contas da China e do governo dos Estados Unidos são recusadas.

- Na conta: usuário raiz, usuários, grupos, papéis (roles), políticas, chaves de acesso, trilhas do CloudTrail e buckets do S3.
- Em cada região ligada: máquinas do EC2, grupos de segurança e bancos do RDS.

**O resto não é lido nem gera aviso.** Uma função Lambda com endereço público, um cluster do EKS, uma fila aberta, um balanceador ou uma
cópia de disco pública não aparecem.

**Região que ficou de fora** de `--regiao` aparece como não verificada e reprova o `--falhar-em`. Região desligada na conta não é lida nem
avisada: nela não se cria nada.

### Permissões que não são calculadas

O Sentinela não simula o IAM. Ele só acusa o poder que continua de pé mesmo contando toda negação e todo limite como se valessem. Quando isso
não decide, escreve "não avaliada", e **não avaliado não quer dizer seguro**. Confira esses avisos à mão. O que não foi avaliado conta como não
verificado: reprova o `--falhar-em`, e um achado que some por causa disso não aparece como corrigido.

- **Condições que ele calcula.** São duas. A da segunda etapa (MFA): para uma pessoa ou um grupo, vale o jeito de entrar que dá mais poder, com
  ela, sem ela ou por chave de acesso. O papel que só serviço da AWS assume, como o de uma máquina, nunca passa por ela, e pode ficar
  barrado. Papel que gente também assume fica em dúvida quando a resposta muda.
- A outra é a de entregar papel só a certos serviços (`iam:PassedToService`). Essa permissão restrita não é acusada **nem avisada**, mesmo que
  um dos serviços, como o Lambda, possa ser usado para ganhar o poder do papel.
- **Condição (`Condition`).** Fora essas, não é avaliada. Uma política ampla que só vale sob condição vira aviso, não achado. O caminho de ataque por
  ela não aparece.
- **Negação (`Deny`).** Sem condição, é descontada. Com condição, vira dúvida.
- **Limite de permissão (permissions boundary).** Só conta quando claramente deixa ou claramente barra. O resto vira dúvida.
- **Regras da organização (SCP e RCP) e política de sessão.** Não são lidas. O relatório lembra disso, mas não sabe se a conta tem alguma. Elas só tiram poder: o que o
  Sentinela acusa pode já estar barrado por elas.
- **Conserto que demora a aparecer.** Enquanto a mesma identidade tiver outra política em dúvida, a retirada da ampla aparece como não
  verificada, e não como corrigida. A dúvida de um grupo vale para as pessoas dele, e a de uma pessoa, para o grupo de que ela pode ter saído.
- **Limite e negação de cada pessoa, no poder que vem do grupo.** O achado é do grupo, e não desconta o que vale só para um membro.
- **Poder somado.** Cada política é avaliada sozinha. Duas que só juntas dão controle não são acusadas.
- **Outros jeitos de subir de poder.** Trocar o código de uma função (`lambda:UpdateFunctionCode`) ou comandar máquinas
  (`ssm:SendCommand`), por exemplo, não é acusado.
- **Administrador de um serviço inteiro.** Quem pode tudo só no S3, por exemplo, não é acusado.
- **Quem pode assumir um papel.** Só é acusado o papel aberto a qualquer conta da AWS. Confiança em outra conta específica, ou em
  provedor externo como o GitHub, não é avaliada.
- **Verificação em duas etapas.** Só a do usuário raiz é conferida. A dos outros usuários, não.
- **Política do próprio recurso.** Só a do S3 é lida. Uma chave do KMS ou um segredo aberto a outra conta não aparece.

### Caminhos de ataque

- **Um trajeto só até a conta:** internet, grupo de segurança, máquina, papel da máquina e conta. O que passa por outro papel
  (`sts:AssumeRole`), por entregar um papel a um serviço (`iam:PassRole`) ou por função não é montado. A permissão aparece como achado
  (SEN-AWS-005), e o caminho não.
- **Papel aberto a qualquer conta** (SEN-AWS-006) é achado crítico, mas não vira caminho no mapa.
- **ACL de rede, tabela de rotas e sub-rede não são lidas.** Uma máquina com IP público numa sub-rede sem saída para a internet pode aparecer como
  exposta. O mesmo vale para IPv6: todo endereço conta como público.
- **Máquina desligada com IP sorteado.** O IP some da resposta. O Sentinela avisa que não dá para saber, e ela não entra em caminho. Isso
  não reprova o `--falhar-em`, mas um achado que some por aí não aparece como corrigido.
- **Origem que é outro grupo de segurança** conta como tráfego interno.
- **A simulação pode deixar o caminho aberto depois de um conserto que fecharia.** Acontece quando há política em dúvida na mesma
  identidade, e quando o banco é aberto pela regra do grupo: a simulação só fecha tirando o acesso público do banco.
- **Um conserto pode soltar outro poder.** Se a política retirada também negava algo, outra política da mesma identidade pode passar a
  valer mais. O texto do conserto manda levar a negação para a política nova.

### S3, bancos e máquinas

- **S3:** quem decide se a política é pública é a própria AWS. Permissão por arquivo, pontos de acesso (access points) e CloudFront não são lidos.
- **Bucket que nega a leitura até a quem administra** fica como não verificado, e a varredura segue.
- **RDS:** não confere se o banco exige criptografia (TLS): isso fica no grupo de parâmetros. Aurora sem servidor da primeira versão não aparece.
- **Dentro da máquina** nada é verificado, como no Google Cloud.
- **Usuário raiz de conta-membro.** Sem senha, não é acusado de falta da segunda etapa.
- **CloudTrail:** uma trilha de uma região só, em região diferente da consultada, não é vista. Trilha da organização que a conta não pode ver vira aviso.

### Uso

- **O vigia não cobre a AWS.** Só `varrer`.
- **Os guias de [detecção](deteccao.md) e de [resposta](resposta.md)** são só do Google Cloud.
- **Custo.** O Sentinela não usa serviço pago, como AWS Config ou GuardDuty. As consultas são grátis, menos as do S3, cobradas por pedido: são
  até cinco por bucket, uma fração de centavo de dólar para cada mil buckets.
- **Proxy.** A leitura da AWS não passa por `HTTPS_PROXY`.

## O que ainda não foi provado

- **A varredura rodou uma vez numa conta real do Google**, em 23/12/2026, pelo Cloud Shell, com a credencial de quem é dono do projeto.
  O projeto era quase vazio: vieram dois achados, os dois corretos (registro de acesso a dados incompleto e uma pessoa dona), e nota 95.
- **Máquinas, firewall, buckets, bancos, chaves e caminhos de ataque** ainda não foram vistos numa conta real, nem projetos grandes ou
  só com os três papéis de leitura. Nesses casos, a prova são respostas montadas à mão.
- Os comandos de conserto, as consultas do BigQuery e as de [deteccao.md](deteccao.md) nunca foram executados numa conta real.
- **Painel idêntico a cada montagem.** O programa sai igual byte a byte. O painel saiu igual em todas as montagens feitas à mão, mas
  diferiu uma vez no GitHub, e a causa não foi achada. A conferência compara duas montagens e mostra o arquivo que mudar.
- Os poderes de cada papel do Google vêm de resumo de busca da documentação oficial.
- A relação com o NIST e a LGPD é orientação técnica. Não é parecer jurídico nem certificação.
- A pontuação é um critério próprio. Serve para comparar o projeto com ele mesmo, não para dizer que está seguro.
