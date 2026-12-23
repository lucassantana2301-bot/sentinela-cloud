# Requisitos

O que o Sentinela Cloud precisa fazer, e por quê. O número é fixo: requisito que sai não devolve o número.

Estar aqui não quer dizer estar pronto. O que tem teste, o que está pela metade e o que ainda falta fica em
[rastreabilidade.md](rastreabilidade.md), conferido por `node scripts/check-traceability.mjs`.

## Detecção

### REQ-DET-01. Acusar acesso amplo demais

Acusa acesso público ao projeto, papel que dá o controle do projeto a pessoa ou conta de serviço, chave de conta de
serviço com mais de 90 dias e papel que permite agir como qualquer conta de serviço do projeto. Conta como controle também o
papel que deixa mudar quem tem acesso. Papel que ele não sabe avaliar, como o personalizado, vira aviso.

**Por quê:** um acesso amplo, antigo ou público pode transformar um vazamento pequeno em controle do projeto.

### REQ-DET-02. Acusar porta aberta para a internet

Acusa regra de firewall que libera, para a internet, todas ou quase todas as portas, uma porta conhecida de administração
(como SSH e RDP) ou de banco de dados, e regra aberta sem registro. Reconhece a internet escrita de qualquer jeito: em IPv6, em
metades ou em faixas menores.

**Por quê:** são portas que não se publicam. E quem só procura `0.0.0.0/0` deixa passar a mesma abertura escrita
de outro jeito.

### REQ-DET-03. Acusar máquina exposta ou sem proteção básica

Acusa máquina com IP público, com a conta padrão e escopo total, com porta serial ligada ou com inicialização
segura desligada.

**Por quê:** quem toma uma máquina passa a agir com a identidade dela.

### REQ-DET-04. Acusar dado exposto ou sem proteção

Acusa bucket público, sem prevenção de acesso público ou com permissão por objeto. Acusa banco de dados aberto
para o mundo, sem exigir TLS ou sem backup automático.

**Por quê:** é onde o dado vaza ou se perde direto, sem que ninguém precise passar por uma máquina.

### REQ-DET-05. Acusar falta de registro de acesso a dados

Acusa projeto que não registra leitura e gravação de dados em todos os serviços, ou que deixa alguma conta de fora do
registro.

**Por quê:** sem registro, fica difícil saber o que foi lido depois de um vazamento.

### REQ-DET-06. Cada regra dispara, e se cala depois da correção

Toda regra do catálogo acusa pelo menos um caso de teste, e a correção que ela orienta apaga o achado. Um
ambiente bem configurado não tem achado.

**Por quê:** regra que nunca dispara parece segurança. Regra que não se cala ensina a ignorar o scanner.

### REQ-DET-07. Não acusar o que o provedor precisa

Não acusa a conta interna do Google que tem, no próprio projeto, o papel que o Google dá a ela. Com outro papel poderoso, ou
vinda de outro projeto, ela é acusada como qualquer outra.

**Por quê:** tirar o acesso das internas pode quebrar o ambiente. Dispensar as de fora deixaria uma porta dos fundos.

## Caminhos de ataque

### REQ-CAM-01. Encadear as falhas até o alvo

Mostra, em ordem, como alguém sai da internet e chega ao controle do projeto, ao controle de uma máquina, aos
arquivos de um bucket ou aos dados de um banco.

**Por quê:** falhas que parecem toleráveis separadas podem, juntas, entregar o projeto. Uma lista não mostra isso.

### REQ-CAM-02. Contar só o que a internet alcança

O caminho leva em conta regras que bloqueiam, prioridade, rede, etiqueta, conta de serviço e versão do IP.

**Por quê:** caminho que não existe faz corrigir a coisa errada. Caminho que existe e não aparece parece segurança.

### REQ-CAM-03. Prometer só a correção que fecha

Cada caminho lista os achados cuja correção, sozinha, tira o alvo do alcance. Se a entrada continua aberta, o caminho aparece
mais curto, e não como fechado. A simulação não promete mais do que a varredura seguinte confirma,
fora a exceção escrita em [limites.md](limites.md#máquinas-buckets-e-bancos).

**Por quê:** quem corrige um item da lista vai achar que terminou.

### REQ-CAM-04. Mostrar também o caminho sem correção única

Mostra o caminho que só fecha com duas ou mais correções juntas, e diz quais são.

**Por quê:** é o mais trabalhoso de fechar, e escondê-lo faz o projeto parecer melhor do que está.

## Honestidade sobre o que não foi visto

### REQ-HON-01. Parar quando falta acesso

Se uma consulta à nuvem falha, a varredura para com erro e diz como resolver. Não entrega relatório parcial.

**Por quê:** um relatório pela metade pareceria um ambiente limpo.

### REQ-HON-02. Ler a lista inteira ou parar

Segue todas as páginas da resposta. Se passar do limite de páginas, para com erro.

**Por quê:** o que ficasse de fora da lista não seria acusado, e ninguém saberia.

### REQ-HON-03. Dar nome ao que não foi lido

Recurso em formato inesperado não derruba a varredura, mas vira um aviso com o nome dele.

**Por quê:** quem lê o resultado precisa saber o que ficou sem verificar.

### REQ-HON-04. Nunca chamar de corrigido o que não foi lido

Toda saída que diz "corrigido", "nada grave", "nenhum achado" ou "em ordem" diz também que há recurso sem leitura.

**Por quê:** o recurso ilegível some da comparação como se tivesse sido corrigido. Dizer "tudo certo" sem estar é
a pior falha deste produto.

### REQ-HON-05. Dizer até onde vai o resultado

Sem achado, o resultado vale para "as regras verificadas". Sem caminho, avisa que isso não garante que não exista
outro.

**Por quê:** nenhum scanner vê tudo. O que este não vê está em [limites.md](limites.md).

### REQ-HON-06. Manter o ID do achado

O mesmo problema no mesmo recurso tem o mesmo ID em toda varredura e em toda versão.

**Por quê:** se o ID mudasse, o histórico contaria todo achado antigo como corrigido e todo atual como novo.

### REQ-HON-07. Registrar também a varredura limpa

Varredura sem achado também gera linha para o BigQuery.

**Por quê:** sem ela, os achados antigos continuariam aparecendo como abertos.

### REQ-HON-08. Comparar só o mesmo projeto

A linha de comando e o painel recusam comparar varreduras de projetos diferentes.

**Por quê:** tudo pareceria novo, ou corrigido.

### REQ-HON-09. Separar "não verificado" de "limpo"

O que uma versão antiga do scanner não verificava aparece como não verificado: nem como limpo, nem como novo.

**Por quê:** comparar com um arquivo antigo daria alarme falso no celular e segurança falsa no painel.

### REQ-HON-10. Código de saída que não engana

`--falhar-em` olha também os caminhos de ataque e o que não foi lido, não só os achados. Opção perdida ou repetida é erro de
uso, nunca código 0.

**Por quê:** várias falhas altas podem formar um caminho crítico, e a automação passaria sem parar.

## Privacidade

### REQ-PRI-01. Aviso sem dado que identifique

O aviso leva só contagens, gravidade, pontuação e título das regras. Nunca nome de projeto, de recurso ou de
pessoa, IP ou texto vindo da varredura.

**Por quê:** ele passa por servidores de terceiros e aparece na tela bloqueada.

### REQ-PRI-02. Segredo não aparece

Token, tópico e conversa entram só por variável de ambiente e não se repetem na tela nem em mensagem de erro. Variável vazia
é erro: o valor padrão levaria o token ao servidor errado.

**Por quê:** a tela vai parar em histórico, log e captura. Quem tem o token controla o bot.

### REQ-PRI-03. Canal difícil de adivinhar e com criptografia

Recusa tópico fácil, canal público do Telegram e servidor sem HTTPS, menos o da própria máquina.

**Por quê:** quem souber o nome do tópico lê os avisos.

### REQ-PRI-04. Relatório só para o dono

Grava o arquivo com permissão 0600 e nunca sobrescreve um que já existe.

**Por quê:** o relatório mostra por onde atacar o ambiente.

### REQ-PRI-05. Nada de real no repositório

A demonstração usa só IP e e-mail reservados para exemplo, e a integração contínua procura segredos no histórico.

**Por quê:** o repositório é público.

## Avisos

### REQ-AVI-01. Avisar só do que merece

Avisa quando surge, ou é corrigida, uma falha crítica ou alta ou um caminho de ataque. O resto fica na tela.

**Por quê:** aviso demais vira aviso ignorado.

### REQ-AVI-02. Avisar quando a mesma falha piora

Problema já conhecido que fica mais grave também gera aviso.

**Por quê:** o ID continua o mesmo, e a comparação diria "sem mudança" justamente quando mais importa.

### REQ-AVI-03. Admitir quando não enxerga

Depois de três varreduras seguidas com falha, o vigia avisa que não consegue verificar. Quando volta, avisa de novo. Avisa
também quando começa, com o que está aberto, e quando desiste logo na primeira varredura.

**Por quê:** o silêncio do vigia não pode parecer segurança.

### REQ-AVI-04. Toda varredura tem prazo, e a que falha avisa

Varredura sem resposta é interrompida. `varrer --avisar` avisa também quando a varredura falha.

**Por quê:** presa ou com credencial vencida, ela deixa o celular tão quieto quanto um projeto sem problema.

### REQ-AVI-05. Não perder aviso em silêncio

Tenta três vezes, confere se a resposta é mesmo do serviço e refaz na rodada seguinte. Se não conseguir, sai com
o código 4, e o arquivo da varredura leva a marca de que o aviso não chegou.

**Por quê:** quem automatiza não olha a tela. Só o código de saída conta o que houve.

### REQ-AVI-06. Marcar a demonstração

Aviso feito com dados inventados diz isso no título e no texto.

**Por quê:** visto fora de contexto, ele assustaria como se fosse real.

### REQ-AVI-07. Avisar quando muda o dono

Pessoa ou grupo que passa a ser dono do projeto gera aviso urgente, seja qual for a gravidade do achado.

**Por quê:** ter uma só pessoa dona é o normal, e por isso o achado é baixo. Quem toma o projeto e tira a dona vira essa pessoa.

### REQ-AVI-08. Continuar de onde parou

O vigia guarda no computador o que o celular já sabe, legível só pela pessoa e com os nomes trocados por códigos. Memória que
outra pessoa podia mudar não é usada.

**Por quê:** religado, ele repetiria tudo ou, pior, calaria o que mudou enquanto esteve parado.

### REQ-AVI-09. Não virar enxurrada

O que fica abrindo e fechando passa a ter um resumo por dia. Falha nova, piora e dono novo avisam sempre na hora.

**Por quê:** quem recebe aviso demais desliga o celular, e perde justamente o que importa.

## Painel

### REQ-PAI-01. Não enviar nada

O arquivo aberto é lido no navegador e não sai dele. Depois de carregado, o painel não faz requisição.

**Por quê:** a varredura mostra por onde atacar o ambiente da pessoa.

### REQ-PAI-02. Não confiar no arquivo aberto

Confere o formato do arquivo inteiro antes de mostrar, recusa acima de 40 MB, 10.000 achados ou 8.000 caminhos e diz o que
fazer. Arquivo adulterado não muda a gravidade nem a orientação de uma regra, e regra desconhecida é recusada.

**Por quê:** ele mostraria um resultado errado com cara de certo, ou um comando malicioso como se fosse conselho.

### REQ-PAI-03. Mostrar o que não foi lido

Mostra quantos recursos ficaram sem leitura, e quais.

**Por quê:** a pontuação não vale para eles.

### REQ-PAI-04. Mapa que dá para conferir

Mostra os passos em ordem, o que interrompe cada caminho e, na simulação, o que ainda falta. Desenha os 8
caminhos mais graves e avisa quando há mais.

**Por quê:** esconder um caminho sem avisar seria dizer que ele não existe.

### REQ-PAI-05. Mapa sem mouse e sem ver o desenho

Funciona pelo teclado e diz em texto o que muda.

**Por quê:** quem usa leitor de tela precisa da mesma informação.

## AWS, em fase experimental

Vale também o que já está escrito acima: parar quando falta acesso, não enviar nada, não confiar no arquivo aberto.

### REQ-AWS-01. Só ler a conta

O pedido só sai se for uma das leituras da lista, por HTTPS e para o endereço oficial da AWS. Todas cabem na política gerenciada
SecurityAudit.

**Por quê:** a credencial da pessoa costuma poder mais do que ler.

### REQ-AWS-02. Acusar as falhas próprias da AWS

Acusa usuário raiz sem verificação em duas etapas ou com chave, pessoa, grupo ou papel com controle amplo, permissão para agir como
outros, papel aberto a qualquer conta, chave com mais de 90 dias, máquina que não exige IMDSv2 e CloudTrail incompleto.

**Por quê:** são os erros que mais facilitam tomar uma conta inteira.

### REQ-AWS-03. Dizer o que não deu para decidir

Política que depende de condição, negação ou limite que a varredura não calcula vira aviso e conta como não
verificado. Nunca vira achado, e um achado que some por isso nunca aparece como corrigido.

**Por quê:** acusar sem saber faz corrigir a coisa errada. Calar parece segurança.

### REQ-AWS-04. Região não lida não parece limpa

Região ligada que ficou de fora aparece como não verificada, e o que havia nela não conta como corrigido.

**Por quê:** um invasor costuma usar a região que ninguém olha.

### REQ-AWS-05. A simulação não promete demais

Depois de qualquer conjunto de consertos, a simulação mostra todos os caminhos que uma varredura nova mostraria.

**Por quê:** uma promessa falsa faz a pessoa parar de corrigir cedo demais.

### REQ-AWS-06. A credencial nunca aparece

Erro de credencial não repete a mensagem original, e trecho com cara de token é escondido.

**Por quê:** a mensagem de assinatura da AWS pode trazer o token da sessão.

### REQ-AWS-07. Conserto da nuvem certa

O achado da AWS traz comandos `aws` e Terraform, com todo valor citado. O texto do Google Cloud não aparece nele, nem o contrário.

**Por quê:** comando da nuvem errada confunde quem está com pressa, e nome hostil não pode virar comando.

## Só leitura e entrada não confiável

### REQ-LEI-01. Só ler a nuvem

Consulta a política de acesso do projeto e lista recursos. Nenhuma chamada altera o ambiente verificado.

**Por quê:** a pessoa precisa poder rodar em produção sem medo de quebrar nada.

### REQ-LEI-02. ID do projeto não muda o endereço

Recusa ID fora do formato do Google antes de montar o endereço da consulta.

**Por quê:** um ID com `../` levaria a consulta para outro lugar.

### REQ-LEI-03. Texto vindo da nuvem não comanda o terminal

Tira do texto que vem da nuvem, inclusive das mensagens de erro, os caracteres que comandam o terminal ou invertem a
escrita.

**Por quê:** quem cria um recurso escolhe o nome, e um nome malicioso poderia apagar ou forjar linhas do relatório.

### REQ-LEI-04. Conserto pronto sem comando escondido

O painel mostra o conserto para copiar. O texto só leva valor no formato que o Google aceita, protegido contra o terminal e o Terraform.
O que não passa vira um marcador que o Google recusa.

**Por quê:** nome de recurso e arquivo de varredura podem vir de quem ataca, e a pessoa vai colar o texto no terminal
dela.
