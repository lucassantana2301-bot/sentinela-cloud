# ADR 0009. A AWS é lida pelo SDK oficial, com uma trava própria

**Situação:** aceita, em fase experimental. **Data:** 22/12/2026, ainda sem commit. Escrita junto com o código.

## Contexto

A AWS não tem um inventário único como o do Google: são 20 consultas em 7 serviços, com três formatos de resposta. A credencial da
pessoa costuma poder mais do que ler. E a linha de comando é publicada num arquivo só, que alguém pode querer auditar.

## Decisão

Usar os clientes oficiais `@aws-sdk/client-*` v3 (Apache-2.0), só com os comandos necessários, e a cadeia padrão de credenciais.

O SDK não decide sozinho o que sai. No último ponto antes da rede, `guard.ts` confere o pedido HTTP já montado: endereço oficial do
serviço, HTTPS e uma das operações da lista. O que não estiver nela é recusado, mesmo que o erro seja nosso ou de uma versão nova do SDK.

## Alternativas

| Opção | Arquivo único | Por que não |
|---|---|---|
| Sem AWS | 1,08 MB | Era o ponto de partida |
| **SDK oficial, forma ES** | **2,88 MB** | Escolhida |
| SDK oficial, forma CommonJS | 5,19 MB | O empacotador não consegue podar o que não é usado |
| `aws4fetch`, leitor de XML e a cadeia oficial de credenciais | cerca de 2,4 MB, por estimativa | Economiza meio megabyte e deixa conosco a assinatura, a paginação, as novas tentativas e a leitura de três formatos |

A medida é da CLI inteira, com as licenças no fim do arquivo. A última linha soma a medida do pacote ao resto e não foi montada por inteiro.

## Consequências

- O arquivo único cresce 1,8 MB, e a instalação ganha 34 pacotes, todos da AWS ou de que ela depende. As versões do que já existia
  não mudaram.
- O SDK só é carregado quando a pessoa usa `--aws`. No arquivo único, isso não reduz o tamanho.
- Para entrar pelo SDK, uma operação nova precisa aparecer em `operations.ts`, com a permissão que pede. Um teste falha se a coleta
  usar outra, e outro prova com pedidos reais de escrita que a trava recusa.
- O login tem uma trava à parte, que só aceita trocas de credencial: `AssumeRole` e `AssumeRoleWithWebIdentity` no STS, e o login do
  Identity Center e do console. A trava da coleta recusa todas elas. Fora das duas ficam a credencial da própria máquina ou contêiner, o
  programa do `credential_process` do perfil e a renovação do login guardado em `~/.aws`, que o SDK faz sozinho.
- Endereço próprio (`AWS_ENDPOINT_URL`), FIPS e dualstack não funcionam: a trava só aceita `amazonaws.com`.
- O SDK não usa `HTTPS_PROXY`. Atrás de proxy, a varredura da AWS não sai.
