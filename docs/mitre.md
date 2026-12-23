# As regras e o MITRE ATT&CK

O [MITRE ATT&CK](https://attack.mitre.org) é um catálogo público de como ataques reais acontecem. Aqui, cada regra do Sentinela
aponta para a técnica que ela ajuda a evitar.

- **Versão da matriz:** ATT&CK Enterprise 20.1, plataforma IaaS (nuvem).
- **O que a ligação quer dizer:** a falha facilita a técnica. Não é sinal de ataque em curso, nem cobertura da técnica inteira.
- **Quem escolheu:** a ligação é análise deste projeto, não do MITRE.
- **O que foi conferido:** ID, nome e plataforma de cada técnica, em 22/12/2026, no
  [arquivo oficial do MITRE](https://github.com/mitre-attack/attack-stix-data/blob/master/enterprise-attack/enterprise-attack-20.1.json).
  Os links desta página não foram abertos.

## Regra por regra

| Regra | Técnica | Por quê |
|---|---|---|
| **SEN-IAM-001** Acesso ao projeto dado a qualquer pessoa | Sem técnica | O acesso público dispensa roubar uma conta, e nenhuma técnica descreve bem isso |
| **SEN-IAM-002** Pessoa ou grupo com controle amplo do projeto | [T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | Quem toma a conta de uma pessoa assim já entra com controle amplo |
| **SEN-IAM-003** Conta de serviço com controle amplo do projeto | [T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | A credencial dela, tomada, vale tudo o que o papel permite |
| **SEN-IAM-004** Chave de conta de serviço antiga | [T1552.001](https://attack.mitre.org/techniques/T1552/001) Credentials In Files<br>[T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | A chave é um arquivo que pode ser copiado. Com a cópia, dá para entrar como a conta |
| **SEN-IAM-005** Permissão para agir como qualquer conta de serviço | [T1548.005](https://attack.mitre.org/techniques/T1548/005) Temporary Elevated Cloud Access | O MITRE cita como exemplo o papel Criador de token do Google |
| **SEN-NET-001** Firewall libera todas as portas para a internet | [T1190](https://attack.mitre.org/techniques/T1190) Exploit Public-Facing Application<br>[T1110](https://attack.mitre.org/techniques/T1110) Brute Force | Todo programa e todo login da máquina ficam ao alcance de qualquer pessoa |
| **SEN-NET-002** Porta de administração aberta para a internet | [T1110](https://attack.mitre.org/techniques/T1110) Brute Force<br>[T1078](https://attack.mitre.org/techniques/T1078) Valid Accounts | Dá para tentar senhas, ou usar uma que vazou |
| **SEN-NET-003** Máquina virtual com IP público | [T1190](https://attack.mitre.org/techniques/T1190) Exploit Public-Facing Application | É a condição para um programa ser atacado da internet. Sozinho, não basta |
| **SEN-NET-004** Porta de banco de dados aberta para a internet | [T1190](https://attack.mitre.org/techniques/T1190) Exploit Public-Facing Application<br>[T1110](https://attack.mitre.org/techniques/T1110) Brute Force | O banco pode ser atacado por uma falha ou por tentativa de senha |
| **SEN-NET-005** Firewall aberto à internet sem guardar registro | Sem técnica | Atrapalha a investigação, mas não dá acesso a ninguém |
| **SEN-VM-001** Máquina com a identidade padrão, sem restrição | [T1552.005](https://attack.mitre.org/techniques/T1552/005) Cloud Instance Metadata API<br>[T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | Quem controla a máquina pega nela a credencial da conta e age no projeto |
| **SEN-VM-002** Acesso de emergência (porta serial) ligado | [T1021.008](https://attack.mitre.org/techniques/T1021/008) Direct Cloud VM Connections | A técnica cita o console serial como exemplo |
| **SEN-VM-003** Máquina sem inicialização segura | Sem técnica | A mais próxima, T1542.003 (Bootkit), não faz parte da matriz de nuvem |
| **SEN-STO-001** Armazenamento (bucket) aberto a qualquer pessoa | [T1530](https://attack.mitre.org/techniques/T1530) Data from Cloud Storage | Os arquivos podem ser baixados sem invadir nada. Não vale se o público só pode enviar |
| **SEN-STO-002** Bucket sem trava própria contra acesso público | Sem técnica | Sem a trava, o bucket não está exposto. Só pode vir a ficar |
| **SEN-STO-003** Bucket com permissão por arquivo | Sem técnica | Avisa que pode haver permissão por arquivo, mas não viu nenhuma |
| **SEN-SQL-001** Banco de dados aceita conexão de qualquer lugar | [T1190](https://attack.mitre.org/techniques/T1190) Exploit Public-Facing Application<br>[T1110](https://attack.mitre.org/techniques/T1110) Brute Force | Só o login separa a internet dos dados |
| **SEN-SQL-002** Banco de dados aceita conexão sem criptografia | [T1040](https://attack.mitre.org/techniques/T1040) Network Sniffing | Quem escuta o caminho lê senhas e dados |
| **SEN-SQL-003** Banco de dados sem backup automático | [T1485](https://attack.mitre.org/techniques/T1485) Data Destruction | Não facilita a entrada, mas torna definitivo o apagamento. O MITRE lista backup como defesa |
| **SEN-LOG-001** Registro de acesso a dados incompleto | Sem técnica | A técnica [T1685.002](https://attack.mitre.org/techniques/T1685/002) é o invasor desligar o registro. Aqui ele nunca foi ligado |

## Regras da AWS

Experimentais. As regras com o mesmo ID da tabela de cima apontam para as mesmas técnicas. Estas só existem na AWS e usam técnicas já
conferidas ali:

| Regra | Técnica | Por quê |
|---|---|---|
| **SEN-AWS-001** Usuário raiz sem verificação em duas etapas | [T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts<br>[T1110](https://attack.mitre.org/techniques/T1110) Brute Force | Só a senha separa um estranho da conta que pode tudo |
| **SEN-AWS-002** Usuário raiz com chave de acesso | [T1552.001](https://attack.mitre.org/techniques/T1552/001) Credentials In Files<br>[T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | A chave pode ser copiada, e vale a conta inteira |
| **SEN-AWS-003** Usuário ou grupo com controle amplo da conta | [T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | Quem toma a conta de uma pessoa assim já entra com controle amplo |
| **SEN-AWS-004** Papel (role) com controle amplo da conta | [T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | A credencial dele, tomada, vale tudo o que a política permite |
| **SEN-AWS-005** Permissão para agir como outros papéis ou usuários | [T1548.005](https://attack.mitre.org/techniques/T1548/005) Temporary Elevated Cloud Access | Assumir um papel ou entregá-lo a um serviço dá o acesso dele |
| **SEN-AWS-006** Papel que qualquer conta da AWS pode assumir | Sem técnica | Dispensa roubar uma conta, como a SEN-IAM-001 |
| **SEN-AWS-007** Chave de acesso antiga | [T1552.001](https://attack.mitre.org/techniques/T1552/001) Credentials In Files<br>[T1078.004](https://attack.mitre.org/techniques/T1078/004) Cloud Accounts | A chave costuma ficar num arquivo. Com a cópia, dá para entrar como o usuário |
| **SEN-AWS-008** Máquina entrega a credencial sem exigir IMDSv2 | [T1552.005](https://attack.mitre.org/techniques/T1552/005) Cloud Instance Metadata API | Um pedido simples, feito por um site com falha, já traz a credencial |
| **SEN-AWS-009** Registro de ações da conta (CloudTrail) incompleto | Sem técnica | A técnica [T1685.002](https://attack.mitre.org/techniques/T1685/002) é o invasor desligar o registro. Aqui ele nunca foi ligado inteiro |

O caminho da internet ao controle da conta segue a primeira linha da tabela abaixo, sem o passo por outra conta.

## Caminhos de ataque

| Caminho | Como entra | O que vem depois |
|---|---|---|
| Da internet ao controle do projeto | T1190, T1110 ou T1078, conforme a porta aberta | T1552.005: pega na máquina a credencial da conta. Se ela age por outra conta, T1548.005. No fim, T1078.004 |
| Da internet ao controle da máquina | T1190, T1110 ou T1078, conforme a porta aberta | Para na máquina |
| Da internet aos arquivos do bucket | Direto | T1530. Bucket público só para envio fica sem técnica |
| Da internet aos dados do banco | T1110 ou T1190 | [T1213.006](https://attack.mitre.org/techniques/T1213/006) Databases |

## Cuidado com IDs antigos

T1562 e T1562.008 aparecem em muito material sobre registro desligado, mas foram revogadas. O ID atual é T1685.002. O MITRE muda IDs
entre versões: ao trocar de versão, confira a tabela inteira.

Para saber se alguém usou uma dessas falhas, veja [deteccao.md](deteccao.md).
