-- PERGUNTA: quais falhas estão abertas há mais tempo?
--
-- Por que importa: é a pauta da próxima reunião. Falha antiga costuma ser falha sem dono. A equipe
-- já se acostumou a vê-la, e quem ataca não se acostuma.
--
-- Resultado esperado com 8 semanas fictícias da loja de demonstração (veja o README):
--
--   projeto           | falha                                        | recurso            | gravidade | dias_aberta | precisao   | vista_desde | conferencia
--   loja-exemplo-demo | Armazenamento (bucket) aberto a qualquer pe… | loja-exemplo-fotos | Crítica   | 49          | pelo menos | 2026-10-26  | vista na última varredura
--   loja-exemplo-demo | Conta de serviço com controle amplo do proj… | loja-exemplo-demo  | Alta      | 49          | pelo menos | 2026-10-26  | vista na última varredura
--   loja-exemplo-demo | Máquina com a identidade padrão, sem restri… | vm-site            | Média     | 49          | pelo menos | 2026-10-26  | vista na última varredura
--   loja-exemplo-demo | Máquina virtual com IP público               | vm-site            | Média     | 49          | pelo menos | 2026-10-26  | vista na última varredura
--   loja-exemplo-demo | Bucket sem trava própria contra acesso públ… | loja-exemplo-fotos | Baixa     | 49          | pelo menos | 2026-10-26  | vista na última varredura
--   loja-exemplo-demo | Máquina sem inicialização segura             | vm-site            | Baixa     | 49          | pelo menos | 2026-10-26  | vista na última varredura
--   loja-exemplo-demo | Pessoa ou grupo com controle amplo do proje… | loja-exemplo-demo  | Baixa     | 49          | pelo menos | 2026-10-26  | vista na última varredura
--
-- Pegadinha: "pelo menos" quer dizer que a falha já estava lá na primeira varredura. A idade certa é
-- desconhecida e pode ser de anos: o histórico começa quando você começou a medir.
--   - No sandbox, o histórico some 60 dias depois de criada a tabela. Sem recarregar os arquivos
--     antigos (veja o README), toda falha parece recente.
--   - A idade vai até a última varredura, não até hoje. Sem varrer, ela para no tempo.
--   - Falha que voltou conta a partir da volta.
--   - "conferencia" igual a "recurso não lido": a última varredura não conseguiu conferir. Não é conserto.
--
-- Precisa de: view sentinela.episodios (arquivo 00).

SELECT
  scope AS projeto,
  falha,
  recurso,
  gravidade,
  severity_rank,
  dias AS dias_aberta,
  IF(ja_existia, 'pelo menos', 'cerca de') AS precisao,
  DATE(aberta_em, 'America/Sao_Paulo') AS vista_desde,
  conferencia,
  como_corrigir
FROM sentinela.episodios
WHERE aberta AND conferencia <> 'dentro de outra falha'
ORDER BY dias_aberta DESC, severity_rank DESC, projeto, falha, recurso
