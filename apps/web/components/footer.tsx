import { useCloud } from './cloud-context';

export function Footer({ isDemo }: { readonly isDemo: boolean }) {
  const isAws = useCloud().provider === 'aws';
  return (
    <footer className="foot">
      <p>
        A pontuação começa em 100 e perde 20 por achado crítico, 10 por alto, 4 por médio e 1 por baixo. É um critério
        próprio, não uma nota oficial. A relação com a LGPD é orientação técnica, não parecer jurídico.
      </p>
      <p>
        {isAws && 'O suporte à AWS é experimental: não foi testado numa conta real, e regras da organização (SCP), ACL de rede e rotas não entram na avaliação. '}
        {isDemo && 'A loja desta demonstração é inventada; os achados saem das regras reais do scanner. '}
        Os arquivos que você abre são lidos só no seu navegador. Nada é enviado.
      </p>
      <a href="https://github.com/lucassantana2301-bot/sentinela-cloud">Código no GitHub</a>
    </footer>
  );
}
