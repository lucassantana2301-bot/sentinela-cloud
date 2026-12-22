# Sentinela Cloud

Scanner de segurança em nuvem, só leitura. Textos para o usuário em português; código em inglês.

## Comandos

- `npm run check`: tipos, lint e testes. Rode antes de cada commit.
- `npm run build && npm run sentinela -- varrer --demo`: varredura com dados fictícios.

## Regras do projeto

- `packages/core` não importa nada de nuvem nem faz rede. Regra nova entra em `packages/core/src/rules.ts`.
- Provedores só traduzem recursos para `packages/core/src/model.ts`. Resposta de API passa por Zod.
- Só chamadas de leitura. Nunca adicione uma que altere o ambiente verificado.
- Falta de acesso interrompe a varredura: relatório parcial pareceria ambiente limpo.
- O ID de uma regra e o cálculo de `finding_id` são estáveis; mudá-los quebra o histórico no BigQuery.
- Campo novo na exportação exige atualizar `bigquery/varreduras.schema.json`; há teste que confere.
- O repositório é público: nunca versione credenciais, resultados de varredura ou nomes de projetos reais.
