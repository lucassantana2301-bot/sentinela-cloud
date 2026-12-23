-- PERGUNTA: alguém virou dono do projeto?
--
-- Por que importa: quem toma um projeto se põe como dono e tira a pessoa de antes. Ter uma pessoa só
-- como dona é normal e aparece como falha baixa, então a troca passa despercebida na nota e no ritmo.
--
-- Pegadinha: lista vazia é o esperado. Cada linha pede uma pergunta: a equipe reconhece essa pessoa e
-- essa data?
--   - Quem já era dono na primeira varredura não aparece.
--   - O resultado traz e-mail. Não mostre em painel compartilhado.
--   - A troca só aparece na varredura seguinte. Para saber quem fez e quando, veja os registros de
--     auditoria do Google Cloud.
--
-- Precisa de: view sentinela.episodios (arquivo 00).

WITH dono AS (
  SELECT DISTINCT
    v.provider,
    v.scope,
    f.finding_id,
    REGEXP_EXTRACT(f.detail, r'^(.+) tem o papel roles/') AS quem
  FROM sentinela.varreduras AS v
  CROSS JOIN UNNEST(v.findings) AS f
  WHERE f.rule_id = 'SEN-IAM-002' AND REGEXP_CONTAINS(f.detail, r'^.+ tem o papel roles/(owner|admin),')
)
SELECT
  e.scope AS projeto,
  d.quem,
  DATE(e.aberta_em, 'America/Sao_Paulo') AS virou_dono_em,
  e.aberta AS ainda_e_dono,
  e.gravidade
FROM sentinela.episodios AS e
JOIN dono AS d
  ON d.provider = e.provider AND d.scope = e.scope AND d.finding_id = e.finding_id
WHERE NOT e.ja_existia
ORDER BY virou_dono_em DESC, projeto, d.quem
