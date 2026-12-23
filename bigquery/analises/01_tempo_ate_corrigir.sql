-- PERGUNTA: quanto tempo levamos para corrigir uma falha, por gravidade?
--
-- Por que importa: é a medida mais direta de resposta da equipe. O esperado é a falha crítica
-- sumir mais rápido que a baixa. Se for o contrário, a fila está na ordem errada.
--
-- Por que mediana, e não média: uma falha esquecida por um ano puxa a média para cima e esconde
-- que as outras fecharam em dias.
--
-- Resultado esperado com 8 semanas fictícias da loja de demonstração (veja o README):
--
--   projeto           | gravidade | corrigidas | mediana_dias_ate_corrigir | maior_prazo_em_dias | abertas | dias_da_aberta_mais_antiga
--   loja-exemplo-demo | Crítica   | 3          | 7                         | 7                   | 1       | 49
--   loja-exemplo-demo | Alta      | 1          | 49                        | 49                  | 1       | 49
--   loja-exemplo-demo | Média     | 3          | 14                        | 28                  | 2       | 49
--   loja-exemplo-demo | Baixa     | 1          | 7                         | 7                   | 3       | 49
--
-- Pegadinha: olhe sempre "abertas" junto. O tempo só existe para o que JÁ foi corrigido. Uma equipe
-- que conserta o fácil e ignora o difícil fica com uma mediana linda.
--   - O prazo pode errar em até um intervalo entre varreduras, para mais ou para menos. Varrendo toda
--     semana, "14 dias" é algo entre 7 e 21.
--   - Falha que já existia na primeira varredura tem prazo maior que o mostrado: ninguém sabe quando
--     ela nasceu.
--   - Com menos de umas 10 corrigidas por gravidade, leia caso a caso. Mediana de três é acaso.
--   - Apagar o recurso também conta como correção.
--   - Falha que voltou conta uma vez por episódio, com a gravidade que tinha no fim de cada um.
--   - Porta que ficou dentro de uma regra que libera tudo não entra em "abertas": conta a falha maior.
--
-- Precisa de: view sentinela.episodios (arquivo 00).

SELECT
  scope AS projeto,
  gravidade,
  severity_rank,
  COUNTIF(NOT aberta) AS corrigidas,
  APPROX_QUANTILES(IF(aberta, NULL, dias), 2 IGNORE NULLS)[SAFE_OFFSET(1)] AS mediana_dias_ate_corrigir,
  MAX(IF(aberta, NULL, dias)) AS maior_prazo_em_dias,
  COUNTIF(aberta AND conferencia <> 'dentro de outra falha') AS abertas,
  MAX(IF(aberta, dias, NULL)) AS dias_da_aberta_mais_antiga
FROM sentinela.episodios
GROUP BY provider, scope, gravidade, severity_rank
ORDER BY projeto, severity_rank DESC
