/** Ícones decorativos: o nome acessível fica sempre no botão. */
const PATHS = {
  play: 'M5 3.2v9.6L13 8z',
  pause: 'M4 3h3v10H4zM9 3h3v10H9z',
  search: 'M7 2a5 5 0 1 0 3 9l3.3 3.3 1-1L11 10a5 5 0 0 0-4-8zm0 1.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z',
  alert: 'M8 1.6a.9.9 0 0 1 .78.45l6.2 10.9a.9.9 0 0 1-.78 1.35H1.8a.9.9 0 0 1-.78-1.35l6.2-10.9A.9.9 0 0 1 8 1.6zM7.25 6v3.75h1.5V6zM8 10.9a.95.95 0 1 0 0 1.9.95.95 0 0 0 0-1.9z',
  arrow: 'M9.2 3.2 8.1 4.3l2.9 2.9H2.5v1.6H11l-2.9 2.9 1.1 1.1L14 8z',
} as const;

export function Icon({ name }: { readonly name: keyof typeof PATHS }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fillRule="evenodd" />
    </svg>
  );
}
