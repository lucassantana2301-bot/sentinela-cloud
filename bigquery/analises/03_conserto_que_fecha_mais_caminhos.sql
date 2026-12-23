-- PERGUNTA: por qual conserto começar para fechar mais caminhos de ataque?
--
-- Por que importa: a lista por gravidade trata cada falha sozinha. Um caminho de ataque junta
-- várias, e cortar um elo derruba o caminho todo. Às vezes uma falha "média" fecha mais caminhos
-- que uma "crítica".
--
-- Resultado esperado com a varredura de demonstração (varrer --demo):
--
--   projeto           | o_que_corrigir                               | recurso            | gravidade | caminhos_que_fecha | caminhos_criticos_que_fecha | deixam_a_maquina_exposta | caminhos_de
--   loja-exemplo-demo | Conta de serviço com controle amplo do proj… | loja-exemplo-demo  | Alta      | 3                  | 2                           | 2                        | 2026-12-22
--   loja-exemplo-demo | Máquina com a identidade padrão, sem restri… | vm-site            | Média     | 3                  | 2                           | 2                        | 2026-12-22
--   loja-exemplo-demo | Armazenamento (bucket) aberto a qualquer pe… | loja-exemplo-fotos | Crítica   | 1                  | 1                           | 0                        | 2026-12-22
--   loja-exemplo-demo | Porta de administração aberta para a intern… | libera-ssh         | Alta      | 1                  | 1                           | 0                        | 2026-12-22
--   loja-exemplo-demo | Máquina virtual com IP público               | vm-site            | Média     | 1                  | 1                           | 0                        | 2026-12-22
--   loja-exemplo-demo | Bucket sem trava própria contra acesso públ… | loja-exemplo-fotos | Baixa     | 1                  | 1                           | 0                        | 2026-12-22
--
-- Pegadinha: não some a coluna. Dois consertos que fecham 2 caminhos cada podem fechar os MESMOS 2.
-- Corrija o primeiro, varra de novo e olhe a lista nova.
--   - "deixam_a_maquina_exposta" maior que 0: o conserto tira o alvo final do alcance, mas a internet
--     ainda chega à máquina. Falta um segundo conserto, e a varredura seguinte mostra qual.
--   - Caminho que só fecha com dois consertos juntos não aparece aqui. O painel web mostra todos.
--   - "caminhos_de" é o dia do arquivo de caminhos. Se for mais antigo que a última varredura, refaça
--     o passo 4 do README.
--   - Um caminho é o que a configuração permite, não prova de invasão.
--
-- Precisa de: view sentinela.episodios (arquivo 00) e tabela sentinela.caminhos (passo 4 do README),
-- porque a exportação para o BigQuery ainda não leva os caminhos de ataque.

WITH caminho_recente AS (
  SELECT DISTINCT provider, scope, scanned_at, path_id, path_severity, finding_id, leaves_shorter
  FROM sentinela.caminhos
  WHERE TRUE
  QUALIFY scanned_at = MAX(scanned_at) OVER (PARTITION BY provider, scope)
),
elo AS (
  SELECT
    c.path_id,
    c.path_severity,
    c.finding_id,
    c.leaves_shorter,
    c.scanned_at,
    e.scope,
    e.falha,
    e.recurso,
    e.gravidade,
    e.severity_rank,
    e.como_corrigir,
    -- Corrigido um elo, o caminho fechou, mesmo que a tabela de caminhos esteja atrasada.
    COUNTIF(e.finding_id IS NULL) OVER (PARTITION BY c.provider, c.scope, c.path_id) = 0 AS caminho_aberto
  FROM caminho_recente AS c
  LEFT JOIN sentinela.episodios AS e
    ON e.provider = c.provider AND e.scope = c.scope AND e.finding_id = c.finding_id AND e.aberta
)
SELECT
  scope AS projeto,
  falha AS o_que_corrigir,
  recurso,
  gravidade,
  COUNT(*) AS caminhos_que_fecha,
  COUNTIF(path_severity = 'critica') AS caminhos_criticos_que_fecha,
  COUNTIF(leaves_shorter) AS deixam_a_maquina_exposta,
  DATE(MAX(scanned_at), 'America/Sao_Paulo') AS caminhos_de,
  como_corrigir
FROM elo
WHERE caminho_aberto
GROUP BY scope, finding_id, falha, recurso, gravidade, severity_rank, como_corrigir
ORDER BY caminhos_criticos_que_fecha DESC, caminhos_que_fecha DESC, severity_rank DESC, projeto, falha, recurso
