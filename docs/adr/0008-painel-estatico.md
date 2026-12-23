# ADR 0008. O painel é um site estático

**Situação:** aceita. **Data:** 22/12/2026, commit `75d996f`. Registrada depois.

## Contexto

O painel não envia a varredura ([ADR 0004](0004-painel-sem-rede.md)), então não precisa de servidor próprio. O README diz que a
pasta gerada "pode ser hospedada em qualquer lugar".

## Decisão

O Next.js gera só arquivos estáticos (`output: 'export'`), em `apps/web/out`. A demonstração é calculada na geração, pelas mesmas
regras do scanner. Para uma subpasta existe `SENTINELA_BASE_PATH`.

## Alternativas

Não ficou registrado que outra opção tenha sido avaliada.

## Consequências

- Não há servidor para manter nem banco para vazar.
- Recursos do Next.js que dependem de servidor ficam de fora.
- A política de conteúdo (CSP) vai dentro da página, posta no fim da geração. Impedir que outro site mostre o painel numa moldura
  só dá por cabeçalho, e isso depende de quem hospeda.
- No navegador só pode entrar `@sentinela/core/browser`, porque o índice do núcleo usa `node:crypto`.
