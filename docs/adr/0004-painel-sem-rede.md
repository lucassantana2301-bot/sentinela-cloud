# ADR 0004. O painel não envia a varredura

**Situação:** aceita. **Data:** 22/12/2026, commit `75d996f`. Registrada depois.

## Contexto

A varredura mostra por onde atacar o ambiente da pessoa. O README promete: "O arquivo é lido só no navegador; o painel não envia
nada."

## Decisão

O painel lê o arquivo no navegador e não faz requisição com ele. Não há servidor, conta nem coleta de uso. O arquivo passa por
Zod antes de aparecer na tela.

## Alternativas

Não ficou registrado que outra opção tenha sido avaliada, como guardar as varreduras num servidor.

## Consequências

- Quem hospeda o painel não recebe a varredura de ninguém.
- O painel não guarda nada: para ver a evolução, a pessoa abre os arquivos de novo.
- A promessa depende do código servido. Quem hospeda pode trocá-lo: veja o [modelo de ameaças](../modelo-de-ameacas.md).
- O site gerado traz uma política de conteúdo (CSP) que manda o navegador barrar qualquer pedido de rede, e um teste no navegador
  falha se houver um. `npm run web`, que é para desenvolvimento, não tem essa política.
