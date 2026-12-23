# Decisões de arquitetura

Cada ADR conta uma decisão que custaria caro desfazer: o que se decidiu, por quê e o que se perde com ela.

| ADR | Decisão | Situação | Data |
|---|---|---|---|
| [0001](0001-scanner-so-leitura.md) | O scanner só lê | Aceita | 22/12/2026 |
| [0002](0002-falta-de-acesso-interrompe.md) | Falta de acesso interrompe a varredura | Aceita | 22/12/2026 |
| [0003](0003-uma-linha-por-varredura.md) | Uma linha por varredura, mesmo limpa | Aceita | 22/12/2026 |
| [0004](0004-painel-sem-rede.md) | O painel não envia a varredura | Aceita | 22/12/2026 |
| [0005](0005-ids-estaveis.md) | O ID do achado não muda | Aceita | 22/12/2026 |
| [0006](0006-caminhos-com-correcao-que-fecha.md) | Cada caminho diz o que o fecha | Aceita | 22/12/2026 |
| [0007](0007-aviso-sem-dado-que-identifique.md) | O aviso não identifica o projeto | Aceita | 22/12/2026 |
| [0008](0008-painel-estatico.md) | O painel é um site estático | Aceita | 22/12/2026 |
| [0009](0009-aws-com-sdk-oficial.md) | A AWS é lida pelo SDK oficial, com uma trava própria | Aceita, experimental | 22/12/2026 |

**Todas até a 0008 foram registradas depois da decisão**, a partir do código, do README e do histórico do Git. A data é a do commit que
trouxe a decisão ou, nas 0006 e 0007, a do registro, porque o código ainda não tinha commit. Onde não ficou escrito que outra
opção foi avaliada, a ADR diz isso em vez de imaginar uma.

## Para registrar a próxima

1. Copie a estrutura de uma ADR daqui e use o próximo número.
2. Escreva antes de programar, com as alternativas que você pesou de verdade.
3. Não reescreva uma decisão antiga. Crie outra, e marque a antiga como "Substituída pela ADR NNNN".
