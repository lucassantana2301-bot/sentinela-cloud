# ADR 0001. O scanner só lê

**Situação:** aceita. **Data:** 22/12/2026, commit `632c578`. Registrada depois.

## Contexto

Quem verifica um ambiente em produção precisa ter certeza de que a ferramenta não vai quebrar nada. O README promete desde o
primeiro commit: "Só lê. Nunca altera nada no ambiente verificado."

## Decisão

O Sentinela só faz consultas de leitura. O conserto é mostrado em texto no painel, e quem executa é a pessoa.

No código, `GcpClient` só oferece GET e POST, e o único POST é `getIamPolicy`, uma leitura que a API expõe assim.

## Alternativas

Não ficou registrado que outra opção tenha sido avaliada, como corrigir sozinho.

## Consequências

- Dá para rodar em produção sem risco de alterar o ambiente.
- Corrigir dá mais trabalho: a pessoa copia, confere e executa.
- O limite é do programa, não da credencial. O escopo pedido é amplo (`cloud-platform`), e quem restringe a leitura são os
  papéis da conta.
- O cliente recusa, antes do login, qualquer pedido que não seja uma das duas consultas, e um teste falha se a coleta pedir outra coisa.
- O teste vigia o que passa por `GcpClient`. Um pedido de rede feito por fora dele não seria notado: isso depende de revisão.
