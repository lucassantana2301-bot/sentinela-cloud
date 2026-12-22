-- Fontes do painel no Looker Studio. Rode com o dataset "sentinela" já criado.

-- Achados abertos: só a última varredura de cada projeto.
CREATE OR REPLACE VIEW sentinela.achados_atuais AS
WITH ultima AS (
  SELECT *
  FROM sentinela.varreduras
  WHERE TRUE
  QUALIFY ROW_NUMBER() OVER (PARTITION BY provider, scope ORDER BY scanned_at DESC) = 1
)
SELECT
  u.scanned_at,
  u.provider,
  u.scope,
  f.finding_id,
  f.rule_id,
  f.title,
  f.severity,
  f.severity_rank,
  f.resource_kind,
  f.resource_id,
  f.resource_name,
  f.location,
  f.detail,
  ARRAY_TO_STRING(f.nist_controls, ', ') AS nist,
  ARRAY_TO_STRING(f.lgpd_articles, ', ') AS lgpd,
  f.remediation
FROM ultima AS u
CROSS JOIN UNNEST(u.findings) AS f;

-- Evolução: uma linha por varredura, inclusive as limpas (total = 0).
CREATE OR REPLACE VIEW sentinela.evolucao AS
SELECT
  scan_id,
  scanned_at,
  provider,
  scope,
  ARRAY_LENGTH(findings) AS total,
  (SELECT COUNTIF(f.severity = 'critica') FROM UNNEST(findings) AS f) AS criticas,
  (SELECT COUNTIF(f.severity = 'alta') FROM UNNEST(findings) AS f) AS altas,
  (SELECT COUNTIF(f.severity = 'media') FROM UNNEST(findings) AS f) AS medias,
  (SELECT COUNTIF(f.severity = 'baixa') FROM UNNEST(findings) AS f) AS baixas
FROM sentinela.varreduras;

-- Histórico: quando cada achado surgiu e se ainda está aberto.
CREATE OR REPLACE VIEW sentinela.historico AS
SELECT
  v.provider,
  v.scope,
  f.finding_id,
  ANY_VALUE(f.title) AS title,
  ANY_VALUE(f.severity) AS severity,
  ANY_VALUE(f.resource_name) AS resource_name,
  MIN(v.scanned_at) AS primeiro_registro,
  MAX(v.scanned_at) AS ultimo_registro,
  MAX(v.scanned_at) = ANY_VALUE(m.mais_recente) AS aberto
FROM sentinela.varreduras AS v
CROSS JOIN UNNEST(v.findings) AS f
JOIN (
  SELECT provider, scope, MAX(scanned_at) AS mais_recente
  FROM sentinela.varreduras
  GROUP BY provider, scope
) AS m
  ON m.provider = v.provider AND m.scope = v.scope
GROUP BY v.provider, v.scope, f.finding_id;
