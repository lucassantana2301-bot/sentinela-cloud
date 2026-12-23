# ADR 0007. O aviso não identifica o projeto

**Situação:** aceita. **Data:** 22/12/2026, ainda sem commit. Registrada depois.

## Contexto

O aviso "passa por servidores de terceiros e aparece na tela bloqueada", como diz o topo de `alerts.ts`. Junto com o nome do
projeto, ele contaria a um estranho onde atacar.

## Decisão

O aviso leva só contagens, gravidade, pontuação e título das regras. Entre as contagens estão quantas pessoas são donas e quantos
recursos não foram lidos. Nunca nome de projeto, de recurso ou de pessoa, IP ou texto
vindo da varredura. O título sai do catálogo, não do arquivo. Todo esse texto nasce num arquivo só, `alerts.ts`.

## Alternativas

Não ficou registrado que outra opção tenha sido avaliada, como criptografar o aviso.

## Consequências

- Um estranho que leia o aviso sabe que alguém tem um problema, mas não quem nem onde.
- Quem vigia dois projetos no mesmo canal não sabe de qual veio o aviso. Precisa olhar a tela.
- "Novo dono no projeto" não diz quem é. A pessoa precisa varrer para ver.
- O vigia precisa lembrar do que já avisou. Essa memória fica no computador, com nomes trocados por códigos.
- Conferir a promessa é fácil: basta ler um arquivo.
- O serviço de aviso ainda vê o endereço de internet e o horário do envio.
