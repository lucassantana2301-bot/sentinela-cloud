# Modelo de ameaças

Quem poderia usar o Sentinela contra a pessoa que o roda, por onde, e o que existe hoje para impedir. O jeito do próprio
scanner errar sem ninguém atacar está em [fmea.md](fmea.md).

Conferido lendo o código em 22/12/2026. É uma análise feita por quem escreve o projeto, não uma auditoria.

## O que se protege

1. **A nuvem verificada.** Nada pode mudar nela.
2. **O resultado da varredura.** Ele mostra por onde atacar o ambiente.
3. **Os segredos:** a credencial do Google, o token e o tópico dos avisos.
4. **A confiança no resultado.** Quem consegue calar o scanner esconde a própria invasão.

## O que se supõe

- O computador de quem varre não está comprometido.
- A API do Google responde a verdade.
- Quem varre tem autorização para isso.

Se uma dessas for falsa, o que está abaixo não basta.

## Como ler

As letras são do método STRIDE: **S** fingir ser outro, **T** adulterar, **R** negar o que fez, **I** vazar, **D** derrubar,
**E** ganhar poder. As fronteiras de 1 a 4 são as
passagens entre os blocos do primeiro desenho em [arquitetura.md](arquitetura.md).

## 1. Da nuvem para a linha de comando

Quem cria um recurso escolhe o nome dele, e esse texto chega ao terminal.

| | Ameaça | Hoje | O que falta ou sobra |
|---|---|---|---|
| T | Nome de recurso que apaga ou forja linhas do relatório | Os caracteres de controle e os invisíveis saem do relatório, e uma última barreira limpa tudo o que vai para a tela, inclusive erro | Nada conhecido |
| T | Resposta fora do formato lida como se fosse boa | Toda resposta passa por Zod. O recurso estranho, o bucket sem política e a lista vazia viram aviso | Recurso que falta na lista é igual a recurso apagado |
| E | ID de projeto que leva a consulta a outro endereço | O ID é conferido antes de montar o endereço, e os servidores são fixos no código | Nada conhecido |
| E | O programa alterar a nuvem | O cliente recusa, antes do login, tudo o que não é uma das duas consultas de leitura, e há testes para isso | Código novo que fizesse um pedido por fora do cliente só seria pego na revisão |
| D | Lista de recursos sem fim, ou resposta que não vem | Para em 500 páginas, e a varredura inteira tem prazo de 10 minutos, login incluído | Nada conhecido |

**Sobra:** a credencial pode mais do que o programa faz. O programa pede o escopo `cloud-platform`; o que limita a leitura
são os papéis da conta. Use uma conta só com os papéis de leitura que o [README](../README.md) lista.

**R:** as consultas saem com a conta de quem varre. O Sentinela não guarda registro próprio de quem rodou.

## 2. Da linha de comando para o celular

O aviso passa por servidor de terceiros (ntfy ou Telegram) e aparece na tela bloqueada.

| | Ameaça | Hoje | O que falta ou sobra |
|---|---|---|---|
| I | O aviso contar qual projeto está aberto | Leva só contagens, gravidade, pontuação e título das regras. Veja a [ADR 0007](adr/0007-aviso-sem-dado-que-identifique.md) | O serviço ainda vê o endereço de internet e o horário |
| I | O segredo aparecer na tela ou num erro | Entra só por variável de ambiente, e o que foi digitado errado não se repete na tela. Variável vazia é erro, para o token não ir ao servidor público | O tópico digitado num `export` fica no histórico do terminal: use `read -rs` |
| I | Alguém ler o tráfego | HTTPS obrigatório, menos na própria máquina, e nenhum redirecionamento é seguido | Nada conhecido |
| S | Alguém adivinhar o tópico, ler e mandar aviso falso | Tópico curto ou fácil é recusado, e `novo-topico` sorteia um | Quem souber o tópico lê e pode publicar um aviso falso. Confira com uma varredura |
| S | Página de login do Wi-Fi responder no lugar do serviço | A resposta precisa ter o formato do serviço e, no ntfy, citar o mesmo tópico se citar algum | Nada conhecido |
| D | O serviço fora do ar esconder o aviso | Até três tentativas, código de saída 4, e o vigia guarda o que atrasou, mesmo se for religado | Dos atrasados, só os mais novos são guardados |

## 3. Do arquivo para o painel e para `--anterior`

O arquivo de varredura pode ter vindo de outra pessoa.

| | Ameaça | Hoje | O que falta ou sobra |
|---|---|---|---|
| T | Arquivo que esconde uma falha ou troca a orientação | No painel, título, gravidade e orientação vêm do catálogo, e o que não combina é recusado, como um achado de outro projeto. O conserto mira só o projeto da tela | Achado apagado não se percebe |
| E | Texto do arquivo virar código na página | O React escreve como texto, e a política de conteúdo (CSP) só deixa rodar o que saiu da geração do site | `npm run web`, de desenvolvimento, não tem a CSP |
| I | O painel enviar a varredura para fora | O código não tem chamada de rede, a CSP barra qualquer uma, e um teste no navegador confere. Veja a [ADR 0004](adr/0004-painel-sem-rede.md) | A CSP não impede que a página mude de endereço, e nenhum teste procura isso |
| D | Arquivo feito para travar a página | O painel limita o tamanho do arquivo, dos textos, das listas e das ligações entre achados e caminhos | Nada conhecido |
| S | Outro site mostrar o painel dentro dele, para enganar quem clica | Nada | Só um cabeçalho da hospedagem impede. O GitHub Pages não permite cabeçalho próprio |

**Sobra:** o arquivo não tem assinatura, e ninguém consegue provar de quem ele veio. E quem hospeda o painel pode trocar o
código dele: para uma varredura real, rode o painel no seu computador ou numa hospedagem que você controla.

## 4. Da linha de comando para o disco e o BigQuery

| | Ameaça | Hoje | O que falta ou sobra |
|---|---|---|---|
| I | Outro usuário do computador ler o relatório | `--saida` grava com permissão 0600 | Essa permissão não protege no Windows. E `>` no terminal usa a permissão padrão |
| T | Um relatório novo apagar o antigo | `--saida` recusa arquivo que já existe | Nada conhecido |
| I | O resultado ir parar no repositório público | O `.gitignore` cobre a pasta `resultados/` e os nomes mais comuns | Com outro nome, numa subpasta, ele passa. Confira antes do commit |
| T | Alguém alterar a memória do vigia para calar um aviso | Pasta e arquivo só da pessoa. Se outros podiam mexer, a memória é descartada, com aviso | Quem já entra na conta dela pode alterar. No Windows, a permissão não é conferida |
| I | A memória do vigia contar quem é dono do projeto | Nomes, e-mails e IPs viram código | Quem abre o arquivo pode testar palpites |
| I | Alguém ler o histórico no BigQuery | Quem carrega a tabela é a pessoa, com os comandos do README | O acesso ao conjunto de dados é decisão dela |

## 5. Do conserto pronto para o terminal

`remediation.ts` monta comandos para copiar com nomes que vieram da nuvem ou de um arquivo.

| | Ameaça | Hoje | O que falta ou sobra |
|---|---|---|---|
| E | Nome de recurso que vira comando ao ser colado | Só entra valor no formato que o Google aceita, entre aspas para o terminal e para o Terraform. O resto vira um marcador, que o Google recusa | O comando é para bash ou zsh. Leia antes de colar |

## 6. Das dependências e da integração contínua

Os fluxos novos ainda não rodaram no GitHub. O que está aqui foi lido em `.github/workflows`.

| | Ameaça | Hoje | O que falta ou sobra |
|---|---|---|---|
| T | Biblioteca trocada por uma maliciosa | Versões travadas no `package-lock.json`, instaladas sem rodar script delas. A falha conhecida reprova, a assinatura do npm é conferida e versão nova espera 7 dias | O que ainda não foi descoberto passa |
| T | Ação do GitHub trocada depois de aprovada | Ações presas ao commit exato | Nada conhecido |
| E | O robô de testes alterar o repositório | Só tem permissão de leitura, e a credencial não fica gravada | Um pull request pode mudar o próprio fluxo: revise à mão o que toca `.github/` |
| T | Uma versão publicada não corresponder ao código | Quem assina não roda código do projeto, a versão sai como rascunho e `scripts/verificar-release.mjs` confere soma e origem | Quem publica o rascunho é uma pessoa |
| I | Um segredo entrar no histórico | O gitleaks procura no histórico e nos arquivos, e o repositório não consegue calar a busca | Ele acha depois que já foi publicado: o segredo precisa ser trocado |

## Achou outra?

Siga o [SECURITY.md](../SECURITY.md) e não abra issue pública.
