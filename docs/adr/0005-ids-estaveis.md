# ADR 0005. O ID do achado não muda

**Situação:** aceita. **Data:** 22/12/2026, commit `632c578`. Registrada depois.

## Contexto

Saber o que é novo e o que foi corrigido pede reconhecer o mesmo problema em duas varreduras. O comentário em `id.ts` avisa:
"Mudar o cálculo quebra o histórico no BigQuery."

## Decisão

O ID é um resumo (SHA-256 cortado) da regra, do recurso e, quando preciso, de uma chave que separa dois achados da mesma regra no
mesmo recurso. Data, texto e gravidade ficam de fora. O ID de uma regra também não muda nem volta a ser usado.

## Alternativas

Não ficou registrado que outra opção tenha sido avaliada.

## Consequências

- Comparar duas varreduras começa por comparar duas listas de IDs. O terminal, o celular e o painel usam a mesma conta,
  `compareScans`.
- Um teste compara o ID com valores calculados na versão 1 e falha se o cálculo mudar.
- Melhorar o texto de uma regra não mexe no histórico.
- O ID não percebe que a mesma falha piorou. Por isso o achado traz também `exposes`, a lista do que está aberto, e a comparação
  olha se ela cresceu. O ID continua o mesmo.
- `exposes` pode ter e-mail, como o detalhe do achado já tem. O campo nunca vai para o celular.
