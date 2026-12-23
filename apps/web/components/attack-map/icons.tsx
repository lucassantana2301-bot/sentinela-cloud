import type { PathNodeKind } from '@sentinela/core/browser';

const KIND_SHAPE: Readonly<Record<PathNodeKind, string>> = {
  internet: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c-5 5-5 13 0 18c5-5 5-13 0-18',
  firewall: 'M3 5h18v14H3zM3 9.7h18M3 14.3h18M12 5v4.7M7.5 9.7v4.6M16.5 9.7v4.6M12 14.3V19',
  instance: 'M4 4h16v7H4zM4 13h16v7H4zM7.5 7.5h.01M7.5 16.5h.01M11 7.5h5.5M11 16.5h5.5',
  identity: 'M4 6h16v13H4zM10 3h4v3M9 12.5a2 2 0 1 0 0-4a2 2 0 1 0 0 4M6.5 16c.4-1.4 1.3-2 2.5-2s2.1.6 2.5 2M14.5 10.5h2.5M14.5 14h2.5',
  bucket: 'M4 6.5c0-1.6 3.6-2.8 8-2.8s8 1.2 8 2.8s-3.6 2.8-8 2.8s-8-1.2-8-2.8M4 6.5l1.9 12.1c.2 1.1 2.7 1.9 6.1 1.9s5.9-.8 6.1-1.9L20 6.5',
  database: 'M4.5 6c0-1.6 3.4-2.8 7.5-2.8s7.5 1.2 7.5 2.8s-3.4 2.8-7.5 2.8S4.5 7.6 4.5 6v12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V6M4.5 12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8',
  project: 'M7 19a4.5 4.5 0 0 1-.6-8.96a6 6 0 0 1 11.6 1.26A3.9 3.9 0 0 1 17.5 19z',
};

function Icon({ shape, className }: { readonly shape: string; readonly className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={shape} />
    </svg>
  );
}

export const KindIcon = ({ kind }: { readonly kind: PathNodeKind }) => <Icon className="am-icon" shape={KIND_SHAPE[kind]} />;
export const CheckIcon = () => <Icon className="am-icon" shape="M5 12.5l4.5 4.5L19 7.5" />;
export const ArrowIcon = () => <Icon className="am-icon" shape="M5 12h13M13 6.5l5.5 5.5l-5.5 5.5" />;
/** Contato aberto de um circuito: duas pontas que não se tocam. */
export const BreakIcon = () => (
  <Icon className="am-icon" shape="M0 12h5.5M18.5 12H24M7.5 14a2 2 0 1 0 0-4a2 2 0 1 0 0 4M16.5 14a2 2 0 1 0 0-4a2 2 0 1 0 0 4" />
);
