-- PERGUNTA: nossa nota está melhorando?
--
-- Por que importa: é a linha que um gestor acompanha todo mês. A nota é a mesma da linha de comando
-- e do painel web: começa em 100 e perde 20 por falha crítica, 10 por alta, 4 por média e 1 por
-- baixa, sem descer de 0.
--
-- Resultado esperado com 8 semanas fictícias da loja de demonstração (veja o README):
--
--   projeto           | dia        | nota | mudou | pontos_perdidos | criticas | altas | medias | baixas | recursos_nao_lidos | mais_recente
--   loja-exemplo-demo | 2026-10-26 | 17   |       | 83              | 2        | 2     | 5      | 3      | 0                  | não
--   loja-exemplo-demo | 2026-11-02 | 41   | 24    | 59              | 1        | 2     | 4      | 3      | 0                  | não
--   loja-exemplo-demo | 2026-11-09 | 45   | 4     | 55              | 1        | 2     | 3      | 3      | 0                  | não
--   loja-exemplo-demo | 2026-11-16 | 25   | -20   | 75              | 2        | 2     | 3      | 3      | 0                  | não
--   loja-exemplo-demo | 2026-11-23 | 49   | 24    | 51              | 1        | 2     | 2      | 3      | 0                  | não
--   loja-exemplo-demo | 2026-11-30 | 70   | 21    | 30              | 0        | 2     | 2      | 2      | 1                  | não
--   loja-exemplo-demo | 2026-12-07 | 28   | -42   | 72              | 2        | 2     | 2      | 4      | 0                  | não
--   loja-exemplo-demo | 2026-12-14 | 59   | 31    | 41              | 1        | 1     | 2      | 3      | 0                  | sim
--   loja-limpa-demo   | 2026-12-14 | 100  |       | 0               | 0        | 0     | 0      | 0      | 0                  | sim
--
-- Pegadinha: a nota para em 0, os pontos perdidos não. De 150 para 105 pontos perdidos houve muito
-- trabalho, e a nota segue 0 nos dois dias. Por isso as duas colunas.
--   - É critério próprio do Sentinela, não nota oficial. Serve para comparar o projeto com ele
--     mesmo, não com outro: projeto maior tem mais onde errar.
--   - "recursos_nao_lidos" maior que 0: a nota desse dia pode estar alta só porque faltou ler algo.
--   - Trocar a versão do Sentinela muda a nota sem que nada tenha mudado no ambiente: regra nova derruba,
--     e gravidade recalibrada pode subir. Anote no gráfico o dia da troca.
--
-- Precisa de: tabela sentinela.varreduras. Os pesos copiam SEVERITY_WEIGHT, em
-- packages/core/src/score.ts, e também estão no arquivo 00.

WITH contagem AS (
  SELECT
    v.provider,
    v.scope,
    v.scan_id,
    v.scanned_at,
    -- Aviso de papel não analisado não é recurso que faltou ler.
    ANY_VALUE((SELECT COUNT(*) FROM UNNEST(v.warnings) AS texto WHERE NOT STARTS_WITH(texto, 'Papel não analisado'))) AS recursos_nao_lidos,
    -- DISTINCT: a mesma varredura carregada duas vezes não dobra a conta.
    COUNT(DISTINCT IF(f.severity = 'critica', f.finding_id, NULL)) AS criticas,
    COUNT(DISTINCT IF(f.severity = 'alta', f.finding_id, NULL)) AS altas,
    COUNT(DISTINCT IF(f.severity = 'media', f.finding_id, NULL)) AS medias,
    COUNT(DISTINCT IF(f.severity = 'baixa', f.finding_id, NULL)) AS baixas
  FROM sentinela.varreduras AS v
  -- LEFT JOIN mantém a varredura sem falha nenhuma, que vale 100. Com CROSS JOIN ela sumiria.
  LEFT JOIN UNNEST(v.findings) AS f
  GROUP BY v.provider, v.scope, v.scan_id, v.scanned_at
),
com_pontos AS (
  SELECT *, 20 * criticas + 10 * altas + 4 * medias + baixas AS pontos_perdidos
  FROM contagem
),
com_nota AS (
  SELECT *, GREATEST(0, 100 - pontos_perdidos) AS nota
  FROM com_pontos
)
SELECT
  scope AS projeto,
  DATE(scanned_at, 'America/Sao_Paulo') AS dia,
  nota,
  nota - LAG(nota) OVER (PARTITION BY provider, scope ORDER BY scanned_at) AS mudou,
  pontos_perdidos,
  criticas,
  altas,
  medias,
  baixas,
  recursos_nao_lidos,
  -- Para o painel mostrar só a nota de agora.
  scanned_at = MAX(scanned_at) OVER (PARTITION BY provider, scope) AS mais_recente
FROM com_nota
ORDER BY projeto, scanned_at
