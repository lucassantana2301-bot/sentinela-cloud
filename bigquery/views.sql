-- Fontes do painel no Data Studio (antigo Looker Studio) e base das análises. Rode com o dataset "sentinela" já criado.
-- As views usam só colunas que a tabela já tinha na versão 1: não é preciso recarregar nada.

-- O que não dá para afirmar: achados conhecidos que faltam numa varredura sem que isso prove conserto.
-- Copia a regra de compareScans, em packages/core/src/compare.ts. Mudou lá, mude aqui.
CREATE OR REPLACE VIEW sentinela.nao_verificados AS
WITH falha AS (
  SELECT DISTINCT v.provider, v.scope, f.finding_id, f.rule_id, f.resource_kind, f.resource_id
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.findings) AS f
),
presenca AS (
  SELECT DISTINCT v.provider, v.scope, v.scan_id, v.scanned_at, f.finding_id, f.rule_id, f.resource_id
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.findings) AS f
),
aviso AS (
  SELECT DISTINCT v.provider, v.scope, v.scan_id, v.scanned_at, texto
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.warnings) AS texto
  -- Este aviso fala de um papel, não de recurso que deixou de ser lido.
  WHERE NOT STARTS_WITH(texto, 'Papel não analisado')
),
motivo AS (
  SELECT a.provider, a.scope, a.scan_id, a.scanned_at, f.finding_id, 'recurso não lido' AS motivo
  FROM aviso AS a
  JOIN falha AS f
    ON f.provider = a.provider AND f.scope = a.scope
  WHERE
    CASE
      -- Só faltou saber quem tem acesso: as regras que olham a configuração do bucket continuam valendo.
      WHEN STARTS_WITH(a.texto, 'Política de bucket') AND f.rule_id IN ('SEN-STO-002', 'SEN-STO-003') THEN FALSE
      -- O aviso traz o recurso entre parênteses.
      WHEN STRPOS(a.texto, '(//') > 0 THEN STRPOS(a.texto, CONCAT('(', f.resource_id, ')')) > 0
      WHEN STARTS_WITH(a.texto, 'Política de bucket') THEN f.resource_kind = 'bucket'
      -- Sem nome, pode ser qualquer recurso, menos o projeto: sem ler a política dele, a varredura para.
      ELSE f.resource_kind <> 'project'
    END
  UNION ALL
  -- A mesma regra de firewall passou a liberar tudo: a porta continua aberta, dentro da falha maior.
  SELECT p.provider, p.scope, p.scan_id, p.scanned_at, f.finding_id, 'dentro de outra falha'
  FROM presenca AS p
  JOIN falha AS f
    ON f.provider = p.provider AND f.scope = p.scope AND f.resource_id = p.resource_id
  WHERE p.rule_id = 'SEN-NET-001' AND f.rule_id IN ('SEN-NET-002', 'SEN-NET-004')
)
SELECT
  m.provider,
  m.scope,
  m.scan_id,
  m.scanned_at,
  m.finding_id,
  -- Com os dois motivos na mesma varredura, vale o que se sabe com certeza.
  MIN(m.motivo) AS motivo
FROM motivo AS m
LEFT JOIN presenca AS p
  ON p.scan_id = m.scan_id AND p.finding_id = m.finding_id
WHERE p.finding_id IS NULL
GROUP BY m.provider, m.scope, m.scan_id, m.scanned_at, m.finding_id;

-- Histórico: quando cada achado surgiu e como está agora.
CREATE OR REPLACE VIEW sentinela.historico AS
WITH varredura AS (
  SELECT DISTINCT provider, scope, scan_id, scanned_at
  FROM sentinela.varreduras
),
registro AS (
  SELECT
    v.provider,
    v.scope,
    f.finding_id,
    -- Título e gravidade do mesmo achado podem mudar com o tempo: vale o mais recente.
    MAX_BY(f.title, v.scanned_at) AS title,
    MAX_BY(f.severity, v.scanned_at) AS severity,
    MAX_BY(f.resource_name, v.scanned_at) AS resource_name,
    MIN(v.scanned_at) AS primeiro_registro,
    MAX(v.scanned_at) AS ultimo_registro
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.findings) AS f
  GROUP BY v.provider, v.scope, f.finding_id
),
-- Varreduras feitas depois da última vez em que o achado apareceu.
depois AS (
  SELECT
    r.provider,
    r.scope,
    r.finding_id,
    COUNTIF(v.scan_id IS NOT NULL AND n.finding_id IS NULL) AS provas_de_conserto,
    MAX_BY(n.motivo, v.scanned_at) AS motivo
  FROM registro AS r
  LEFT JOIN varredura AS v
    ON v.provider = r.provider AND v.scope = r.scope AND v.scanned_at > r.ultimo_registro
  LEFT JOIN sentinela.nao_verificados AS n
    ON n.scan_id = v.scan_id AND n.finding_id = r.finding_id
  GROUP BY r.provider, r.scope, r.finding_id
)
SELECT
  r.provider,
  r.scope,
  r.finding_id,
  r.title,
  r.severity,
  r.resource_name,
  r.primeiro_registro,
  r.ultimo_registro,
  d.provas_de_conserto = 0 AS aberto,
  CASE
    WHEN d.provas_de_conserto > 0 THEN 'corrigido'
    WHEN d.motivo = 'recurso não lido' THEN 'não verificado'
    WHEN d.motivo = 'dentro de outra falha' THEN 'dentro de outra falha'
    ELSE 'aberto'
  END AS situacao
FROM registro AS r
JOIN depois AS d
  ON d.provider = r.provider AND d.scope = r.scope AND d.finding_id = r.finding_id;

-- Achados abertos de cada projeto. O que a última varredura não conseguiu ler continua na lista, com verificado = falso.
CREATE OR REPLACE VIEW sentinela.achados_atuais AS
WITH ultimo AS (
  SELECT
    v.scanned_at,
    v.provider,
    v.scope,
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
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.findings) AS f
  WHERE TRUE
  QUALIFY ROW_NUMBER() OVER (PARTITION BY v.provider, v.scope, f.finding_id ORDER BY v.scanned_at DESC) = 1
)
SELECT
  u.scanned_at,
  u.provider,
  u.scope,
  u.finding_id,
  u.rule_id,
  u.title,
  u.severity,
  u.severity_rank,
  u.resource_kind,
  u.resource_id,
  u.resource_name,
  u.location,
  u.detail,
  u.nist,
  u.lgpd,
  u.remediation,
  h.situacao = 'aberto' AS verificado
FROM ultimo AS u
JOIN sentinela.historico AS h
  ON h.provider = u.provider AND h.scope = u.scope AND h.finding_id = u.finding_id
WHERE h.situacao IN ('aberto', 'não verificado');

-- Evolução: uma linha por varredura, inclusive as limpas (total = 0) e as carregadas duas vezes.
CREATE OR REPLACE VIEW sentinela.evolucao AS
WITH varredura AS (
  SELECT scan_id, scanned_at, provider, scope, findings, warnings
  FROM sentinela.varreduras
  WHERE TRUE
  QUALIFY ROW_NUMBER() OVER (PARTITION BY provider, scope, scan_id ORDER BY scanned_at) = 1
)
SELECT
  scan_id,
  scanned_at,
  provider,
  scope,
  ARRAY_LENGTH(findings) AS total,
  (SELECT COUNTIF(f.severity = 'critica') FROM UNNEST(findings) AS f) AS criticas,
  (SELECT COUNTIF(f.severity = 'alta') FROM UNNEST(findings) AS f) AS altas,
  (SELECT COUNTIF(f.severity = 'media') FROM UNNEST(findings) AS f) AS medias,
  (SELECT COUNTIF(f.severity = 'baixa') FROM UNNEST(findings) AS f) AS baixas,
  -- Maior que 0: o total desse dia pode estar baixo só porque faltou ler algo.
  (SELECT COUNT(*) FROM UNNEST(warnings) AS texto WHERE NOT STARTS_WITH(texto, 'Papel não analisado')) AS recursos_nao_lidos
FROM varredura;
