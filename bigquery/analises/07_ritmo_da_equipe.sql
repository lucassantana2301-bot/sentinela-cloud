-- PERGUNTA: estamos consertando mais rápido do que surgem falhas novas?
--
-- Por que importa: a nota diz onde você está; o ritmo diz para onde vai. Com "saldo" acima de zero
-- por semanas seguidas, a fila cresce mesmo com a equipe trabalhando muito, e aí o assunto é
-- prevenção, não esforço.
--
-- Resultado esperado com 8 semanas fictícias da loja de demonstração (veja o README):
--
--   projeto           | semana     | novas | voltaram | corrigidas | saldo
--   loja-exemplo-demo | 2026-11-02 | 0     | 0        | 2          | -2
--   loja-exemplo-demo | 2026-11-09 | 0     | 0        | 1          | -1
--   loja-exemplo-demo | 2026-11-16 | 0     | 1        | 0          | 1
--   loja-exemplo-demo | 2026-11-23 | 0     | 0        | 2          | -2
--   loja-exemplo-demo | 2026-12-07 | 2     | 0        | 0          | 2
--   loja-exemplo-demo | 2026-12-14 | 0     | 0        | 3          | -3
--
-- Pegadinha: as falhas da primeira varredura ficam de fora. Elas não "surgiram" naquela semana, só
-- foram vistas pela primeira vez, e contá-las criaria um pico falso no começo do gráfico.
--   - Também ficam de fora as que nenhuma varredura anterior tinha conseguido conferir.
--   - Regra nova no Sentinela faz falha antiga parecer nova. Desconte a semana em que trocou de versão.
--   - Troca de dono do projeto dá saldo 0: uma falha some e outra nasce. Veja a análise 09.
--   - Semana sem mudança não gera linha. Num gráfico de barras, ela aparece como espaço vazio.
--   - A data é a da varredura que notou a mudança, não a do dia em que alguém mexeu.
--   - Varrer com mais frequência acha mais aberturas e fechamentos rápidos. Mudou a frequência, não
--     compare com o período anterior.
--
-- Precisa de: view sentinela.episodios (arquivo 00).

WITH evento AS (
  SELECT
    scope,
    aberta_em AS quando,
    IF(episodio = 1, 'nova', 'voltou') AS tipo
  FROM sentinela.episodios
  WHERE NOT ja_existia
  UNION ALL
  SELECT scope, corrigida_em, 'corrigida'
  FROM sentinela.episodios
  WHERE NOT aberta
)
SELECT
  scope AS projeto,
  DATE_TRUNC(DATE(quando, 'America/Sao_Paulo'), WEEK(MONDAY)) AS semana,
  COUNTIF(tipo = 'nova') AS novas,
  COUNTIF(tipo = 'voltou') AS voltaram,
  COUNTIF(tipo = 'corrigida') AS corrigidas,
  COUNTIF(tipo <> 'corrigida') - COUNTIF(tipo = 'corrigida') AS saldo
FROM evento
GROUP BY projeto, semana
ORDER BY projeto, semana
