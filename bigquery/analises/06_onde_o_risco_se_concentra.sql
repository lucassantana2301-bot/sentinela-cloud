-- PERGUNTA: em quais recursos o risco se concentra?
--
-- Por que importa: se poucos recursos somam a maior parte dos pontos perdidos, o plano de ação
-- cabe em uma linha. "acumulado" responde "se eu arrumar os primeiros N, quanto do problema some?".
--
-- Resultado esperado com 8 semanas fictícias da loja de demonstração (veja o README):
--
--   projeto           | recurso            | tipo_de_recurso | falhas | criticas | pontos | parte_do_total | acumulado
--   loja-exemplo-demo | loja-exemplo-fotos | Bucket          | 2      | 1        | 21     | 0.512          | 0.512
--   loja-exemplo-demo | loja-exemplo-demo  | Projeto         | 2      | 0        | 11     | 0.268          | 0.78
--   loja-exemplo-demo | vm-site            | Máquina         | 3      | 0        | 9      | 0.22           | 1.0
--
-- Pegadinha: concentração não é gravidade. Um recurso com dez falhas baixas soma 10 pontos e fica
-- atrás de outro com uma crítica, mas muitas falhas juntas podem indicar um recurso abandonado.
--   - Falha de permissão fica no projeto, não na pessoa que a tem: "Projeto" no topo pede olhar
--     quem tem acesso.
--   - O que a última varredura não conseguiu ler continua somando aqui, e na nota (análise 04) não.
--   - Os pontos são critério do Sentinela. Um bucket com fotos do site e um com documentos de
--     clientes pesam igual aqui; só quem conhece o negócio sabe a diferença.
--
-- Precisa de: view sentinela.episodios (arquivo 00).

WITH por_recurso AS (
  SELECT
    provider,
    scope,
    resource_id,
    recurso,
    tipo_de_recurso,
    COUNT(*) AS falhas,
    COUNTIF(severity_rank = 4) AS criticas,
    SUM(pontos) AS pontos
  FROM sentinela.episodios
  WHERE aberta AND conferencia <> 'dentro de outra falha'
  GROUP BY provider, scope, resource_id, recurso, tipo_de_recurso
)
SELECT
  scope AS projeto,
  recurso,
  tipo_de_recurso,
  falhas,
  criticas,
  pontos,
  ROUND(pontos / SUM(pontos) OVER (PARTITION BY provider, scope), 3) AS parte_do_total,
  ROUND(
    SUM(pontos) OVER (
      PARTITION BY provider, scope
      ORDER BY pontos DESC, resource_id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) / SUM(pontos) OVER (PARTITION BY provider, scope),
    3
  ) AS acumulado
FROM por_recurso
ORDER BY projeto, pontos DESC, resource_id
