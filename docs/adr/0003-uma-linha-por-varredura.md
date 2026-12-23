# ADR 0003. Uma linha por varredura, mesmo limpa

**Situação:** aceita. **Data:** 22/12/2026, commit `632c578`. Registrada depois.

## Contexto

O histórico no BigQuery precisa responder "o que está aberto agora?". Se a varredura limpa não deixasse registro, a última linha
seria a de quando havia problema. É o que diz `export.ts`: sem ela, "o painel mostraria os achados antigos como se seguissem
abertos".

## Decisão

Cada varredura vira uma linha, com os achados aninhados dentro dela. A varredura sem achado também gera a sua.

## Alternativas

- **Não gravar a varredura limpa.** Recusada pelo motivo acima.
- Não ficou registrado que uma linha por achado tenha sido avaliada.

## Consequências

- "Aberto agora" é o que está na última linha do projeto, e a evolução conta também os dias bons.
- As consultas precisam de `UNNEST`, menos familiar para quem começa em SQL.
- A última linha é escolhida pela data da varredura. Um relógio adiantado confunde: veja a F-16 em [fmea.md](../fmea.md).
- Os caminhos de ataque ainda não vão na linha.
