-- PERGUNTA: dá para confiar nos números deste painel?
--
-- Por que importa: painel bonito com dado velho engana mais que painel nenhum. Esta é a etapa de
-- limpeza e conferência, e deve aparecer antes dos gráficos, não no rodapé.
--
-- Resultado esperado com 8 semanas fictícias da loja de demonstração (veja o README), consultado em 15/12/2026:
--
--   projeto           | situacao                                     | varreduras | ultima_em  | dias_sem_varrer | maior_intervalo_em_dias | varreduras_com_falta_de_leitura | cargas_repetidas | papeis_a_conferir
--   loja-exemplo-demo | Confiável                                    | 8          | 2026-12-14 | 1               | 7                       | 1                               | 1                | 0
--   loja-limpa-demo   | Pouco histórico: ainda não dá para falar em… | 1          | 2026-12-14 | 1               |                         | 0                               | 0                | 0
--
-- Pegadinha: "Confiável" fala do dado, não da segurança. Um projeto cheio de falhas pode ter dados
-- ótimos.
--   - Projeto que nunca foi varrido não aparece aqui: a lista só conhece quem tem ao menos uma
--     varredura.
--   - Carga repetida não estraga as análises, que já a descontam. É sinal de que o passo de carga
--     rodou duas vezes.
--   - "papeis_a_conferir" conta papéis personalizados ou de contas internas do Google que o Sentinela não
--     julga. Confira no console o que cada um permite; os nomes estão na coluna warnings da tabela.
--   - O limite de 8 dias serve para quem varre toda semana. Varre todo dia? Troque por 2.
--
-- Precisa de: tabela sentinela.varreduras.

WITH varredura AS (
  SELECT
    provider,
    scope,
    scan_id,
    scanned_at,
    COUNT(*) AS cargas,
    -- Papel não analisado é outra coisa: a leitura funcionou, mas ninguém julgou o que o papel permite.
    ANY_VALUE((SELECT COUNT(*) FROM UNNEST(warnings) AS texto WHERE NOT STARTS_WITH(texto, 'Papel não analisado'))) AS recursos_nao_lidos,
    ANY_VALUE((SELECT COUNT(*) FROM UNNEST(warnings) AS texto WHERE STARTS_WITH(texto, 'Papel não analisado'))) AS papeis_nao_analisados
  FROM sentinela.varreduras
  GROUP BY provider, scope, scan_id, scanned_at
),
com_intervalo AS (
  SELECT
    *,
    TIMESTAMP_DIFF(
      scanned_at,
      LAG(scanned_at) OVER (PARTITION BY provider, scope ORDER BY scanned_at),
      DAY
    ) AS dias_desde_a_anterior
  FROM varredura
),
por_projeto AS (
  SELECT
    scope,
    COUNT(*) AS varreduras,
    DATE(MAX(scanned_at), 'America/Sao_Paulo') AS ultima_em,
    TIMESTAMP_DIFF(CURRENT_TIMESTAMP(), MAX(scanned_at), DAY) AS dias_sem_varrer,
    MAX(dias_desde_a_anterior) AS maior_intervalo_em_dias,
    COUNTIF(recursos_nao_lidos > 0) AS varreduras_com_falta_de_leitura,
    MAX_BY(recursos_nao_lidos, scanned_at) AS nao_lidos_na_ultima,
    MAX_BY(papeis_nao_analisados, scanned_at) AS papeis_a_conferir,
    SUM(cargas - 1) AS cargas_repetidas
  FROM com_intervalo
  GROUP BY provider, scope
)
SELECT
  scope AS projeto,
  CASE
    WHEN dias_sem_varrer > 8 THEN 'Desatualizado: varra de novo'
    WHEN nao_lidos_na_ultima > 0 THEN 'Incompleto: a última varredura não leu tudo'
    WHEN varreduras < 4 THEN 'Pouco histórico: ainda não dá para falar em tendência'
    ELSE 'Confiável'
  END AS situacao,
  varreduras,
  ultima_em,
  dias_sem_varrer,
  maior_intervalo_em_dias,
  varreduras_com_falta_de_leitura,
  cargas_repetidas,
  papeis_a_conferir
FROM por_projeto
ORDER BY projeto
