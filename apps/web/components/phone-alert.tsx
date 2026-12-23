import { useCloud } from './cloud-context';
import { CopyButton } from './copy-button';
import { SectionHead } from './section-head';
import './phone-alert.css';

const RUN = 'npm run sentinela --';

/** Cada parte fica inteira na linha: um traço no fim confundiria quem copia à mão. */
function Command({ parts }: { readonly parts: readonly string[] }) {
  return (
    <>
      <code>
        {parts.map((part) => (
          <span key={part}>{part} </span>
        ))}
      </code>
      <CopyButton text={parts.join(' ')} label="Copiar comando" />
    </>
  );
}

/** Só explica. Quem varre e avisa é a linha de comando; o painel não envia nada. */
export function PhoneAlert() {
  const isAws = useCloud().provider === 'aws';
  return (
    <section className="section" aria-labelledby="phone-title" id="aviso" tabIndex={-1}>
      <SectionHead titleId="phone-title" title="Aviso no celular" lead="Quando algo piora, você fica sabendo." />
      <p className="phone-text">
        {isAws
          ? 'Este painel só mostra. Quem avisa é a linha de comando. Na AWS, o vigia que roda sozinho ainda não existe: o aviso sai a cada varredura que você fizer.'
          : 'Este painel só mostra. Quem avisa é a linha de comando: ela varre o projeto a cada 15 minutos e manda uma notificação para o seu celular quando algo grave aparece, piora ou é corrigido.'}
      </p>
      <ol className="phone-steps surface">
        <li>
          <h3>Crie o seu canal de aviso</h3>
          <Command parts={[RUN, 'novo-topico']} />
        </li>
        <li>
          <h3>Siga o que ele mostrar</h3>
          <p>
            Você instala o aplicativo ntfy, que é gratuito, digita nele o tópico sorteado e cola no terminal a linha que o
            guarda. Um aviso de teste confirma que funciona. O tópico vale como senha: não mostre a ninguém.
          </p>
        </li>
        {isAws ? (
          <li>
            <h3>No mesmo terminal, varra e avise</h3>
            <Command parts={[RUN, 'varrer --aws', '--avisar ntfy']} />
            <p className="hint">Usa a credencial padrão da AWS neste computador. O suporte à AWS é experimental: não foi testado numa conta real.</p>
          </li>
        ) : (
          <li>
            <h3>No mesmo terminal, deixe vigiando</h3>
            <Command parts={[RUN, 'vigiar', '--projeto SEU-PROJETO', '--intervalo 15m', '--avisar ntfy']} />
            <p className="hint">
              Troque SEU-PROJETO pelo ID do seu projeto no Google Cloud. Na primeira vez, chega no celular o aviso
              “Vigia começou”, com a situação de agora. Se não chegar, confira o canal.
            </p>
          </li>
        )}
      </ol>
      <p className="hint">Os comandos rodam na pasta do Sentinela, depois de npm ci e npm run build.</p>
    </section>
  );
}
