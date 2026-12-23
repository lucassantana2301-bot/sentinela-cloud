# Como contribuir

Achou uma falha de segurança? Não abra issue: veja [SECURITY.md](SECURITY.md).

## Antes de mandar

Precisa do Node.js 22.22.2 ou mais novo: os testes do painel não abrem nos anteriores. Para só usar o Sentinela, basta o 22.12.

```bash
npm ci
npm run check
```

O `check` roda tipos, lint e testes. Confere também se cada requisito tem código e teste, ou uma lacuna escrita, e se os
documentos não ficaram para trás.

Mudou o painel? Rode também os testes no navegador:

```bash
npm run web:build
npx playwright install chromium
npm run test:e2e
```

As regras do projeto estão em [CLAUDE.md](CLAUDE.md), e o que o scanner precisa fazer, em
[docs/requisitos.md](docs/requisitos.md). O motivo das escolhas grandes está em
[docs/adr/README.md](docs/adr/README.md). Nunca mande
credencial, resultado de varredura ou nome de projeto real: o repositório é público.

## Regra nova

1. Descreva a regra em `packages/core/src/catalog.ts`, escreva a verificação em `rules.ts` e o conserto em
   `remediation.ts`. Se faltar um dos três, o projeto não compila.
2. Precisa de um dado que o scanner ainda não lê? Crie o campo em `packages/core/src/model.ts`. Em
   `packages/provider-gcp`, `schemas.ts` confere a resposta do Google e `map.ts` traduz.
3. Teste um caso que a regra acusa e um parecido que ela não pode acusar.
4. Ponha a regra e o teste num requisito de [docs/rastreabilidade.json](docs/rastreabilidade.json) e atualize a tabela:

   ```bash
   node scripts/check-traceability.mjs --escrever
   ```

Regra só da AWS: os arquivos são `catalog-aws.ts`, `rules-aws.ts` e `remediation-aws.ts`, e o provedor é
`packages/provider-aws`. Consulta nova entra em `operations.ts`, com a permissão que pede, e precisa caber na política SecurityAudit.

O ID de uma regra não muda nem volta a ser usado: o histórico das pessoas depende dele.

## Correção de falha

1. Escreva primeiro o teste que mostra a falha.
2. Fechou uma lacuna? Apague o `gap` do requisito e cite o teste novo. O script aponta cada documento que ainda diz
   "Pendente".
3. Se ela fazia o scanner dizer que estava tudo bem sem estar, conte o caso em [docs/fmea.md](docs/fmea.md).

## Textos

Português simples na tela e nos documentos, inglês nos identificadores. Todo aviso diz o que houve e o que fazer.

## Licença

O projeto usa a licença [Apache-2.0](LICENSE). A sua contribuição entra sob essa mesma licença, sem termos extras, a menos
que você diga o contrário de forma explícita. É o que prevê a seção 5 dela. Mande só o que é seu ou o que a licença de
origem deixa redistribuir.
