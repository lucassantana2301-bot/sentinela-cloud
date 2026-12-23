# Como o Sentinela pode falhar

Análise de modos de falha (FMEA) do próprio scanner. A pergunta é uma só: **de que jeito ele pode deixar alguém tranquilo
sem motivo?**

Conferido lendo o código em 22/12/2026. O que ele nunca se propôs a ver está em [limites.md](limites.md).

## Como ler

A gravidade mede a falsa segurança, não o trabalho de corrigir:

- **Crítica:** o projeto está aberto, e o Sentinela dá boa notícia ou fica quieto.
- **Alta:** o perigo aparece em algum lugar, mas não onde se olha primeiro.
- **Média:** exagera o perigo, ou depende de uma situação rara.

Não há nota de frequência: ninguém mediu, e um número inventado enganaria.

**Pendente** é falha aberta, com o requisito que a descreve em [rastreabilidade.md](rastreabilidade.md). **Sobra** é o que o
Sentinela não resolve hoje, por limite aceito ou decisão ainda não tomada.

## Críticas

### F-01. A internet entra e ninguém acusa

- **Causa:** a mesma abertura pode ser escrita de muitos jeitos, e a lista de portas perigosas nunca está completa.
- **Efeito:** a regra de firewall ou o banco abertos não viram achado nem caminho de ataque.
- **Como se percebe:** não se percebe pelo Sentinela.
- **Proteção:** ele soma os endereços públicos de cada regra, em vez de comparar textos. Faixa que não entende vira "não lido".
  Regra com quase todas as portas conta como tudo aberto.
- **Sobra:** abertura menor que o corte ou dividida entre regras, faixa larga de portas e porta trocada. Veja
  [limites.md](limites.md#rede).

### F-02. Quem controla o projeto não aparece

- **Causa:** um papel dá mais poder do que o nome diz.
- **Efeito:** alguém com o mesmo poder de um Owner fica fora da lista.
- **Como se percebe:** conferindo a política de acesso no console.
- **Proteção:** a lista de `roles.ts` cobre os papéis que controlam o projeto, os que mudam quem tem acesso e os que agem por
  outra conta. Papel personalizado gera aviso. Conta interna do Google só é dispensada no próprio projeto e com o papel que o
  Google dá a ela.
- **Sobra:** quem administra um serviço inteiro, como o Cloud Storage, não é acusado. Papel herdado e grupo também ficam de fora; se ninguém tem acesso dado
  direto no projeto, ele avisa que não conseguiu verificar.

### F-03. O que não foi lido vira "corrigido"

- **Causa:** o recurso em formato inesperado sai da varredura, e a ausência parece correção.
- **Efeito:** uma boa notícia falsa.
- **Como se percebe:** a tela, o relatório e o celular dizem que a varredura ficou incompleta.
- **Proteção:** uma conta só, `compareScans`, separa "corrigido" de "não verificado" para o terminal, o celular e o painel.
  Bucket sem a política de acesso também conta como não lido, e projeto em que ninguém tem acesso dado direto também. No BigQuery, a
  view `nao_verificados` segue a mesma regra.
- **Pendente (REQ-HON-04):** falta teste automático dessas views. Elas foram conferidas à mão, fora do BigQuery.
- **Sobra:** recurso que o Google deixa de listar é igual a recurso apagado.

### F-04. A falta de acesso vira relatório vazio

- **Causa:** permissão faltando, API desligada ou lista cortada no meio.
- **Efeito:** seria um relatório limpo de um ambiente que ninguém leu.
- **Como se percebe:** a varredura para, diz como resolver e sai com o código 3.
- **Proteção:** qualquer consulta recusada interrompe tudo, e uma lista sem fim também. Lista que chega vazia, sem nem o projeto,
  vira aviso. Veja a [ADR 0002](adr/0002-falta-de-acesso-interrompe.md).

### F-05. O vigia para, e o silêncio parece segurança

- **Causa:** credencial vencida ou presa, rede fora do ar, computador desligado.
- **Efeito:** uma falha nova passa sem aviso.
- **Como se percebe:** com `--avisar`, o celular recebe "Vigia não consegue verificar" depois de três falhas seguidas, ou "Vigia
  parou" se a primeira varredura esbarra em permissão.
- **Proteção:** toda varredura tem prazo de 10 minutos. O vigia avisa quando começa, com o que está aberto, e `varrer --avisar`
  avisa quando falha.
- **Sobra:** computador desligado ou terminal fechado não avisa nada. Não há sinal de vida.

### F-06. O perigo mora onde ele não olha

- **Causa:** ele lê a política de acesso do projeto e poucos tipos de recurso, e o inventário do Google pode atrasar.
- **Efeito:** "Nenhum achado" com um serviço aberto ao lado.
- **Como se percebe:** não se percebe pelo Sentinela.
- **Proteção:** os textos dizem "nas regras verificadas", e [limites.md](limites.md) lista o que fica de fora.
- **Sobra:** é limite aceito.

### F-17. Alguém toma o projeto, e o achado é baixo

- **Causa:** ter uma só pessoa dona é o normal, então o achado dela tem gravidade baixa.
- **Efeito:** quem toma o projeto e tira a dona vira essa pessoa, sem falha grave nenhuma na lista.
- **Como se percebe:** o celular recebe "Novo dono no projeto", e o painel mostra a troca em primeiro lugar.
- **Proteção:** dono novo é contado à parte e avisa sempre na hora, seja qual for a gravidade.
- **Sobra:** numa varredura isolada, sem outra para comparar, só a pessoa sabe se reconhece o dono.

## Altas

### F-07. A falha conhecida piora, e a tela diz "sem mudança"

- **Causa:** o ID continua o mesmo, [de propósito](adr/0005-ids-estaveis.md).
- **Efeito:** um bucket público que passa de leitura para controle total não chamaria atenção.
- **Como se percebe:** a tela diz "piorou", e o celular avisa.
- **Proteção:** o achado traz a lista do que está aberto, e a comparação olha se ela cresceu.
- **Sobra:** arquivo antigo não tem essa lista. Papel personalizado dado a mais uma pessoa não avisa de novo.

### F-08. O caminho de ataque some quando o ambiente piora

- **Causa:** duas falhas abertas ao mesmo tempo, em que corrigir uma não basta.
- **Efeito:** o mapa ficaria mais vazio com o projeto mais aberto.
- **Como se percebe:** o caminho aparece com o aviso de que é preciso corrigir mais de uma coisa.
- **Proteção:** caminho sem conserto único continua à vista, com os grupos que o fecham juntos. Cada placa de rede e cada versão
  de IP é avaliada à parte.
- **Sobra:** os caminhos que ele não monta estão em [limites.md](limites.md). O mapa vazio avisa que não garante que não exista
  outro.

### F-09. A automação passa com perigo aberto

- **Causa:** olhar só os achados, ou o npm ficar com a opção quando falta o `--`.
- **Efeito:** o pipeline fica verde.
- **Como se percebe:** pelo código de saída.
- **Proteção:** `--falhar-em` conta também o caminho de ataque e o recurso não lido. Opção engolida pelo npm, repetida ou junto de
  `--ajuda` sai com 2.
- **Sobra:** acesso que ele não sabe avaliar vira aviso e não muda o código. Sem `--falhar-em`, a saída é 0 mesmo com falhas.

### F-10. O aviso não chega

- **Causa:** rede, serviço fora do ar, página de login do Wi-Fi.
- **Efeito:** a pessoa não fica sabendo.
- **Como se percebe:** pela tela e pelo código de saída 4.
- **Proteção:** até três tentativas quando a falha pode passar sozinha, e a resposta precisa ser do serviço. O vigia guarda os
  avisos atrasados, mesmo se for religado. Em `varrer`, o arquivo leva a marca, e o aviso seguinte conta tudo o que está aberto.
- **Sobra:** aceito pelo serviço não quer dizer visto no celular. Dos atrasados, só os mais novos são guardados.

### F-11. A nota é lida como garantia

- **Causa:** a pontuação só desconta o que foi achado.
- **Efeito:** nota alta passa por projeto seguro.
- **Como se percebe:** a palavra e a frase ao lado da nota dizem a situação.
- **Proteção:** uma falha crítica ou um caminho crítico bastam para "Em risco". O painel não diz "Em ordem" com falha alta, caminho
  aberto ou leitura incompleta.
- **Sobra:** "Em ordem" vale só para o que as regras olham.

### F-18. Aviso demais, e a pessoa desliga o celular

- **Causa:** algo que abre e fecha sem parar.
- **Efeito:** o aviso que importa se perde no meio.
- **Como se percebe:** pelo aviso "Está abrindo e fechando".
- **Proteção:** depois de três voltas em 24 horas, vem um resumo por dia. Recurso que não dá para ler avisa no máximo uma vez por dia, e
  vigia que para e é religado sozinho, uma vez por hora. Falha nova, piora e dono novo não esperam.
- **Sobra:** rede que cai e volta em ciclo gera um par de avisos a cada volta. Dono que entra e sai avisa em toda entrada.

## Médias

### F-12. Um arquivo antigo dá alarme falso

- **Causa:** a versão 1 não calculava caminhos e tinha menos regras.
- **Efeito:** o que ela não procurava parece ter surgido agora.
- **Como se percebe:** muitos itens "novos" logo depois de atualizar o Sentinela.
- **Proteção:** o painel compara só as regras que ela tinha. Na linha de comando, `--anterior` com arquivo assim conta o que está
  aberto, sem dizer que é novo.

### F-13. Um arquivo adulterado engana o painel

- **Causa:** o arquivo de varredura pode ser editado.
- **Efeito:** uma falha pode sumir da tela.
- **Como se percebe:** varrendo de novo.
- **Proteção:** título, gravidade e orientação são os do catálogo. O painel recusa regra desconhecida, texto gigante, ID repetido e
  data no futuro, e mostra o caractere escondido.
- **Sobra:** o arquivo não tem assinatura. Achado apagado não se percebe, e o detalhe de cada achado vem do arquivo. Abra só o que
  você gerou.

### F-14. A correção prometida não fecha o caminho

- **Causa:** a pessoa troca a regra que libera tudo por uma que deixa aberta a porta do site.
- **Efeito:** o caminho seria dado como resolvido e continuaria aberto.
- **Como se percebe:** a simulação mantém o caminho aberto, inteiro ou mais curto.
- **Proteção:** o caminho só cita a correção que tira o alvo do alcance, e diz o que sobra. Um teste compara a simulação com uma nova
  varredura.
- **Sobra:** quando erra, a simulação costuma errar para o lado mais grave. A exceção é a regra de firewall que mira uma conta de
  serviço: trocar a conta da máquina pode tirá-la de um bloqueio e abrir uma entrada que a simulação não mostra. Veja
  [limites.md](limites.md#máquinas-buckets-e-bancos).

### F-15. Um alarme falso leva a quebrar o ambiente

- **Causa:** acusar um acesso de que o provedor precisa, ou uma porta que outra regra já fecha.
- **Efeito:** a pessoa tira o acesso e algo para de funcionar.
- **Como se percebe:** só depois da mudança.
- **Proteção:** o conserto pronto diz o risco antes do primeiro comando e traz como desfazer. O plano do painel nunca manda tirar um
  dono.
- **Sobra:** o achado de firewall não olha bloqueio nem prioridade; o caminho de ataque olha. Bloqueio limitado a alguns destinos
  não conta como proteção.

### F-16. O histórico muda de sentido

- **Causa:** mudar o cálculo do ID, ou varrer com o relógio do computador adiantado.
- **Efeito:** tudo parece corrigido e novo, ou uma varredura velha segue como a última.
- **Como se percebe:** pela virada brusca no histórico.
- **Proteção:** um teste compara o ID com valores calculados na versão 1. O painel e `--anterior` recusam data no futuro.
- **Sobra:** o BigQuery não recusa: `views.sql` escolhe a última varredura pela data.

### F-19. A memória do vigia o faz calar

- **Causa:** arquivo velho, estragado, de outra versão ou alterado por outra pessoa.
- **Efeito:** ele acharia que o celular já sabe de uma falha que não sabe.
- **Como se percebe:** o celular recebe "Vigia recomeçou do zero".
- **Proteção:** memória que não dá para aproveitar é descartada, com aviso. Se não consegue gravar, ele apaga a antiga e tenta de
  novo a cada rodada.
- **Sobra:** quem já entra na conta da pessoa no computador pode alterar o arquivo. O que o protege é a permissão, não o código.

## Quando achar outra

Escreva primeiro o teste que mostra a falha. Se ela fazia o scanner dizer que estava tudo bem sem estar, conte o caso aqui,
com causa, efeito e proteção. O número não volta a ser usado.
