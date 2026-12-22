# Sentinela Cloud

Scanner de segurança em nuvem, só leitura. Textos para o usuário em português; código em inglês.

## Comandos

- `npm run check`: tipos, lint e testes. Rode antes de cada commit.
- `npm run build && npm run sentinela -- varrer --demo`: varredura com dados fictícios.
- `npm run web`: painel em http://localhost:3000. `npm run web:build`: site estático em `apps/web/out`.

## Regras do projeto

- `packages/core` não importa nada de nuvem nem faz rede. Regra nova entra em `packages/core/src/rules.ts`.
- Provedores só traduzem recursos para `packages/core/src/model.ts`. Resposta de API passa por Zod.
- No navegador, importe de `@sentinela/core/browser`; o índice do núcleo usa `node:crypto`.
- O painel não faz rede: a varredura da pessoa nunca sai do navegador. Arquivo aberto passa por Zod.
- As cores de gravidade foram validadas para daltonismo; não troque sem validar de novo.
- Só chamadas de leitura. Nunca adicione uma que altere o ambiente verificado.
- Falta de acesso interrompe a varredura: relatório parcial pareceria ambiente limpo.
- O ID de uma regra e o cálculo de `finding_id` são estáveis; mudá-los quebra o histórico no BigQuery.
- Campo novo na exportação exige atualizar `bigquery/varreduras.schema.json`; há teste que confere.
- O repositório é público: nunca versione credenciais, resultados de varredura ou nomes de projetos reais.
