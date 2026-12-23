export const HELP = `Sentinela Cloud: scanner de segurança em nuvem (somente leitura)

Uso:
  npm run sentinela -- COMANDO [opções]

Comandos:
  varrer --projeto ID           verifica um projeto
  varrer --demo                 verifica uma loja inventada
  varrer --aws                  verifica uma conta da AWS (experimental)
  vigiar --projeto ID           verifica sempre e conta o que mudou
  vigiar --demo                 mostra o vigia em poucos segundos
  regras                        lista as regras por nível (com --aws, as da AWS)
  novo-topico                   sorteia um tópico do ntfy
  avisar-teste --canal CANAL    manda um aviso de teste ao celular

Exemplo:
  npm run sentinela -- varrer --demo

Opções de varrer:
  --projeto ID         projeto do Google Cloud a verificar
  --demo               usa dados fictícios, sem conta na nuvem
  --formato FORMATO    texto (padrão), json ou ndjson (para o BigQuery)
  --saida ARQUIVO      grava em arquivo, legível só pelo seu usuário
  --falhar-em NÍVEL    sai com código 1 se houver achado ou caminho de ataque
                       critica, alta, media ou baixa (ou pior), ou se algum
                       recurso ficou sem verificação. Acesso que o Sentinela não
                       sabe avaliar vira aviso, mas não muda o código
  --avisar CANAL       avisa no celular (ntfy ou telegram) se há algo grave ou
                       se a varredura falhou
  --anterior ARQUIVO   com --avisar, compara com esta varredura em JSON e avisa
                       só o que mudou

Opções de varrer na AWS, que é experimental e não foi testada em conta real:
  --aws                usa a credencial padrão da AWS, ou dados fictícios com
                       --demo. A credencial precisa da política SecurityAudit
  --perfil NOME        perfil da AWS a usar
  --regiao CÓDIGO      lê só estas regiões, ex.: sa-east-1,us-east-1 (padrão:
                       todas as ligadas). As outras aparecem sem verificação
  Na AWS, política que não deu para avaliar também reprova o --falhar-em.

Opções de vigiar, só para o Google Cloud:
  --projeto ID ou --demo
  --avisar CANAL       avisa no celular o que está grave e, depois, o que mudar
  --intervalo TEMPO    pausa entre rodadas, ex.: 1h (padrão: 15m; mínimo: 5m)

  O vigia avisa quando começa. Depois, guarda no seu computador o que o celular
  já sabe, para continuar de onde parou. Os nomes são trocados por códigos, mas
  quem abrir o arquivo pode testar palpites e confirmar um e-mail. Trate como
  arquivo privado.
  Se três varreduras seguidas falharem, ele avisa que não consegue verificar, e
  de novo quando voltar. O que fica abrindo e fechando passa a ter um resumo por
  dia. Falha nova, piora e dono novo avisam sempre na hora.

Outras:
  --canal CANAL        ntfy ou telegram, em avisar-teste
  --ajuda              mostra esta mensagem

O aviso passa por servidores de terceiros e aparece na tela bloqueada. Por isso
leva só contagens, gravidade, pontuação e título das regras. Configure o canal
por variável de ambiente; em opção, o segredo ficaria no histórico do terminal:
  SENTINELA_NTFY_TOPICO      tópico do ntfy; funciona como senha
  SENTINELA_NTFY_SERVIDOR    servidor ntfy próprio (padrão: https://ntfy.sh)
  SENTINELA_NTFY_TOKEN       token de acesso, se o servidor pedir
  SENTINELA_TELEGRAM_TOKEN   token do bot do Telegram
  SENTINELA_TELEGRAM_CHAT    número da sua conversa com o bot
Para digitar um segredo sem deixar rastro: read -rs NOME && export NOME

Códigos de saída:
  0  tudo certo
  1  há algo no nível de --falhar-em, ou recurso sem verificação
  2  uso incorreto
  3  falha na varredura, ou a tela foi fechada antes do fim
  4  a varredura funcionou, mas o aviso não foi entregue
Se couber mais de um, vale nesta ordem: 3, 4, 1.
`;
