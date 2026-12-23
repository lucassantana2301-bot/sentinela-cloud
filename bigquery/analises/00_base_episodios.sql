-- BASE das análises 01, 02, 03, 05, 06 e 07. Rode uma vez, antes delas.
--
-- O que é: uma linha por EPISÓDIO de cada falha. Um episódio começa na primeira varredura que
-- mostra a falha e termina na primeira varredura seguinte que não a mostra mais. Se ela reaparece,
-- começa outro episódio.
--
-- Por que existe: a tabela guarda "fotos" (cada varredura lista o que está aberto naquele dia).
-- Prazo, recaída e idade são sobre o que acontece ENTRE as fotos, e é isso que esta view calcula.
--
-- Cuidados que ela já toma:
--   1. Varredura carregada duas vezes conta uma vez só (o sandbox não tem DELETE para limpar).
--   2. Varredura sem nenhuma falha também conta: é ela que prova o conserto.
--   3. Se o recurso não pôde ser lido numa varredura, a falta da falha ali não vira conserto. Vale o
--      que disser a próxima leitura. O mesmo quando a regra de firewall passou a liberar tudo: a porta
--      segue aberta, dentro da falha maior.
--   4. A gravidade é a do fim de cada episódio, porque a mesma falha pode mudar de gravidade.
--
-- Precisa de: view sentinela.nao_verificados (arquivo bigquery/views.sql, rodado antes deste).
--
-- Os pesos de "pontos" copiam SEVERITY_WEIGHT, em packages/core/src/score.ts. Mudou lá, mude aqui
-- e na análise 04.

CREATE OR REPLACE VIEW sentinela.episodios AS
WITH varredura AS (
  SELECT DISTINCT provider, scope, scan_id, scanned_at
  FROM sentinela.varreduras
),
limites AS (
  SELECT
    provider,
    scope,
    MAX(scanned_at) AS ultima_varredura
  FROM varredura
  GROUP BY provider, scope
),
presenca AS (
  SELECT DISTINCT v.scan_id, f.finding_id, f.severity_rank
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.findings) AS f
),
-- O título e a orientação de uma regra podem mudar de versão: vale o texto mais recente.
falha AS (
  SELECT
    v.provider,
    v.scope,
    f.finding_id,
    MAX_BY(f.rule_id, v.scanned_at) AS rule_id,
    MAX_BY(f.title, v.scanned_at) AS falha,
    MAX_BY(f.resource_kind, v.scanned_at) AS resource_kind,
    MAX_BY(f.resource_id, v.scanned_at) AS resource_id,
    MAX_BY(f.resource_name, v.scanned_at) AS recurso,
    MAX_BY(f.remediation, v.scanned_at) AS como_corrigir
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.findings) AS f
  GROUP BY v.provider, v.scope, f.finding_id
),
-- Cada falha em cada varredura do projeto que permite dizer se ela estava lá ou não.
linha_do_tempo AS (
  SELECT
    f.provider,
    f.scope,
    f.finding_id,
    v.scanned_at,
    p.severity_rank,
    p.finding_id IS NOT NULL AS presente
  FROM falha AS f
  JOIN varredura AS v
    ON v.provider = f.provider AND v.scope = f.scope
  LEFT JOIN presenca AS p
    ON p.scan_id = v.scan_id AND p.finding_id = f.finding_id
  LEFT JOIN sentinela.nao_verificados AS n
    ON n.scan_id = v.scan_id AND n.finding_id = f.finding_id
  WHERE n.finding_id IS NULL
),
com_anterior AS (
  SELECT
    *,
    LAG(presente) OVER (PARTITION BY provider, scope, finding_id ORDER BY scanned_at) AS presente_antes
  FROM linha_do_tempo
),
-- Episódio 0: varreduras que leram o recurso antes de a falha existir.
numerada AS (
  SELECT
    *,
    COUNTIF(presente AND NOT IFNULL(presente_antes, FALSE))
      OVER (PARTITION BY provider, scope, finding_id ORDER BY scanned_at) AS episodio
  FROM com_anterior
),
episodio AS (
  SELECT
    provider,
    scope,
    finding_id,
    episodio,
    MIN(IF(presente, scanned_at, NULL)) AS aberta_em,
    MIN(IF(presente, NULL, scanned_at)) AS corrigida_em
  FROM numerada
  GROUP BY provider, scope, finding_id, episodio
),
gravidade_final AS (
  SELECT provider, scope, finding_id, episodio, MAX_BY(severity_rank, scanned_at) AS severity_rank
  FROM numerada
  WHERE presente
  GROUP BY provider, scope, finding_id, episodio
),
sem_a_falha AS (
  SELECT DISTINCT provider, scope, finding_id
  FROM episodio
  WHERE episodio = 0
),
-- O que a última varredura não pôde confirmar.
pendente AS (
  SELECT n.provider, n.scope, n.finding_id, n.motivo
  FROM sentinela.nao_verificados AS n
  JOIN limites AS l
    ON l.provider = n.provider AND l.scope = n.scope AND l.ultima_varredura = n.scanned_at
)
SELECT
  e.provider,
  e.scope,
  e.finding_id,
  e.episodio,
  f.rule_id,
  f.falha,
  g.severity_rank,
  CASE g.severity_rank WHEN 4 THEN 'Crítica' WHEN 3 THEN 'Alta' WHEN 2 THEN 'Média' WHEN 1 THEN 'Baixa' END AS gravidade,
  CASE g.severity_rank WHEN 4 THEN 20 WHEN 3 THEN 10 WHEN 2 THEN 4 WHEN 1 THEN 1 END AS pontos,
  CASE f.resource_kind
    WHEN 'project' THEN 'Projeto'
    WHEN 'instance' THEN 'Máquina'
    WHEN 'firewall' THEN 'Firewall'
    WHEN 'bucket' THEN 'Bucket'
    WHEN 'database' THEN 'Banco de dados'
    WHEN 'service-account-key' THEN 'Chave de acesso'
    ELSE f.resource_kind
  END AS tipo_de_recurso,
  f.resource_id,
  f.recurso,
  f.como_corrigir,
  e.aberta_em,
  e.corrigida_em,
  e.corrigida_em IS NULL AS aberta,
  -- Nenhuma varredura chegou a ler o recurso sem a falha: a idade verdadeira é maior que a calculada.
  e.episodio = 1 AND s.finding_id IS NULL AS ja_existia,
  -- Só para as abertas: a última varredura viu a falha ou não pôde conferir?
  IF(e.corrigida_em IS NULL, IFNULL(p.motivo, 'vista na última varredura'), NULL) AS conferencia,
  TIMESTAMP_DIFF(IFNULL(e.corrigida_em, l.ultima_varredura), e.aberta_em, DAY) AS dias,
  l.ultima_varredura
FROM episodio AS e
JOIN falha AS f
  ON f.provider = e.provider AND f.scope = e.scope AND f.finding_id = e.finding_id
JOIN gravidade_final AS g
  ON g.provider = e.provider AND g.scope = e.scope AND g.finding_id = e.finding_id AND g.episodio = e.episodio
JOIN limites AS l
  ON l.provider = e.provider AND l.scope = e.scope
LEFT JOIN sem_a_falha AS s
  ON s.provider = e.provider AND s.scope = e.scope AND s.finding_id = e.finding_id
LEFT JOIN pendente AS p
  ON p.provider = e.provider AND p.scope = e.scope AND p.finding_id = e.finding_id
WHERE e.episodio > 0
