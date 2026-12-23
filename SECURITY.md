# Segurança

## Como avisar de uma falha

Não abra uma issue pública. Use o canal privado do GitHub:

1. Abra a aba **Security** deste repositório e entre em **Advisories**.
2. Clique em **Report a vulnerability**.
3. Conte o que acontece, como repetir e o que alguém conseguiria com isso.

Use dados inventados. `npm run sentinela -- varrer --demo` gera um exemplo pronto. **Nunca mande credencial, varredura
ou nome de recurso de um projeto de verdade**, nem pelo canal privado.

O botão não apareceu? O canal ainda não foi ligado. Abra uma issue dizendo só que quer relatar uma falha de segurança,
sem nenhum detalhe, e espere o contato. Não há prazo de resposta combinado.

## O que mais interessa

- **O scanner dizer que está tudo bem quando não está.** É a pior falha deste produto: um perigo que sai como limpo, uma
  falha dada como corrigida sem estar, um vigia parado em silêncio. Os casos conhecidos estão em
  [docs/fmea.md](docs/fmea.md).
- Nome de projeto, recurso, pessoa ou segredo que saia do computador de quem varre.
- Qualquer chamada que altere a nuvem verificada.
- Nome de recurso ou arquivo de varredura que faça algo no terminal ou no painel.

O que o scanner sabidamente não vê está em [docs/limites.md](docs/limites.md), e o que ainda falta nele, em
[docs/rastreabilidade.md](docs/rastreabilidade.md). Sobre isso, uma issue comum serve.

`infra/demo` e `lab` têm falhas de propósito. Elas não contam.

Achou algo grave **no seu projeto do Google Cloud**, e não no Sentinela? Veja [docs/resposta.md](docs/resposta.md).

## Para quem mantém o projeto

O canal privado precisa ser ligado uma vez, no GitHub: **Settings**, **Advanced Security**, **Private vulnerability
reporting**, **Enable**. Para ser avisado de um relato, acompanhe o repositório (**Watch**) com os alertas de segurança
ligados. O passo a passo oficial está na
[documentação do GitHub](https://docs.github.com/code-security/security-advisories/repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository).
