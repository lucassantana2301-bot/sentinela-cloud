-- PERGUNTA: quais falhas foram corrigidas e voltaram?
--
-- Por que importa: falha que volta aponta um problema de processo, não de conserto. Alguém refaz a
-- configuração à mão, ou um script antigo a recria. Consertar de novo sem achar a causa é enxugar gelo.
--
-- Resultado esperado com 8 semanas fictícias da loja de demonstração (veja o README):
--
--   projeto           | falha                                        | recurso     | gravidade | vezes_que_voltou | menor_intervalo_ate_voltar_em_dias | aberta_agora | voltou_por_ultimo_em
--   loja-exemplo-demo | Firewall libera todas as portas para a inte… | libera-tudo | Crítica   | 1                | 14                                 | não          | 2026-11-16
--
-- Pegadinha: lista vazia não prova que nada voltou. Entre duas varreduras, uma falha pode abrir e
-- fechar sem ninguém ver.
--   - Recurso apagado e recriado com outro nome aparece como falha nova, não como volta.
--   - Recurso que não pôde ser lido numa varredura não é contado como corrigido e, por isso, também
--     não aparece aqui como volta falsa.
--
-- Precisa de: view sentinela.episodios (arquivo 00).

WITH com_anterior AS (
  SELECT
    *,
    LAG(corrigida_em) OVER (PARTITION BY provider, scope, finding_id ORDER BY episodio) AS corrigida_antes
  FROM sentinela.episodios
)
SELECT
  scope AS projeto,
  falha,
  recurso,
  MAX_BY(gravidade, episodio) AS gravidade,
  MAX_BY(severity_rank, episodio) AS severity_rank,
  COUNT(*) - 1 AS vezes_que_voltou,
  MIN(TIMESTAMP_DIFF(aberta_em, corrigida_antes, DAY)) AS menor_intervalo_ate_voltar_em_dias,
  LOGICAL_OR(aberta) AS aberta_agora,
  DATE(MAX(aberta_em), 'America/Sao_Paulo') AS voltou_por_ultimo_em
FROM com_anterior
GROUP BY provider, scope, finding_id, falha, recurso
HAVING COUNT(*) > 1
ORDER BY severity_rank DESC, vezes_que_voltou DESC, projeto, falha, recurso
