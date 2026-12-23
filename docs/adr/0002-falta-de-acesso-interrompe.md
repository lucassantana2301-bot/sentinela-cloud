# ADR 0002. Falta de acesso interrompe a varredura

**Situação:** aceita. **Data:** 22/12/2026, commit `632c578`. Registrada depois.

## Contexto

Uma varredura faz três consultas. Se uma for recusada, ainda daria para mostrar o resto. O comentário em `collect.ts` diz por
que não: "um relatório parcial pareceria 'limpo'".

## Decisão

Qualquer consulta que falha para a varredura inteira, com o código de saída 3 e uma mensagem que diz como resolver. O mesmo vale
para uma lista que passa do limite de páginas.

Um recurso isolado em formato inesperado é diferente: vira aviso com o nome dele, e a varredura segue.

## Alternativas

- **Entregar o que deu para ler.** Recusada pelo motivo acima.

## Consequências

- Relatório entregue quer dizer que as três consultas responderam.
- Quem tem acesso a só uma parte do projeto não recebe nada, nem essa parte.
- O aviso de recurso ilegível precisa aparecer em toda saída, porque ele é um relatório parcial em miniatura.
  O terminal, o celular, o painel e o `--falhar-em` já fazem isso.
- **Pendente (REQ-HON-04):** as views do BigQuery já separam o que não foi lido do que foi corrigido, mas não têm teste automático.
