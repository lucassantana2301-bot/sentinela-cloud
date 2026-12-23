# ADR 0006. Cada caminho diz o que o fecha

**Situação:** aceita. **Data:** 22/12/2026, ainda sem commit. Registrada depois.

## Contexto

Uma lista de falhas não mostra que três delas, juntas, entregam o projeto. E quem corrige um item indicado vai achar que terminou.

## Decisão

O núcleo monta caminhos da internet até algo valioso. Cada um diz o que o interrompe:

- `brokenBy`: cada achado cuja correção, sozinha, tira o alvo do alcance. Pode vir vazio.
- `brokenByTogether`: os grupos que só resolvem juntos.
- `shorter`: o que sobra quando o alvo sai do alcance e a entrada continua aberta.

Caminho sem conserto único aparece do mesmo jeito. O comentário em `attack-paths.ts` diz por quê: "esconder um risco por falta de
conserto simples seria pior".

O caminho é apresentado como o que a configuração permite, não como prova de invasão.

## Alternativas

- **Esconder o caminho que nenhuma correção fecha sozinha.** Foi assim no começo. Mudou porque o mapa ficava mais vazio com o
  projeto mais aberto.

## Consequências

- O painel consegue simular uma correção e montar o plano só com o arquivo, sem recalcular as regras.
- Testes comparam a simulação com uma nova varredura: nos casos testados, ela não promete mais.
- Na dúvida, a simulação erra para o lado mais grave, e pode manter aberto um caminho que a varredura seguinte não mostra mais.
- Ela só conhece os caminhos de hoje: não vê o que um conserto pode abrir. O caso conhecido é a regra de firewall que mira a conta da
  máquina, descrito em [limites.md](../limites.md#máquinas-buckets-e-bancos).
- Quem lê o arquivo precisa tratar os três campos. Olhar só `brokenBy` esconde os caminhos mais difíceis de fechar.
