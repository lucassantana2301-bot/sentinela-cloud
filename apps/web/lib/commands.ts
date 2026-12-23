import { matches } from './search';

export const COMMAND_GROUPS = ['Ações', 'Achados', 'Varreduras'] as const;
export type CommandGroup = (typeof COMMAND_GROUPS)[number];

/** Sem busca, a lista mostra só o começo de cada grupo: quem abre quer ver o que existe, não tudo. */
const PREVIEW: Readonly<Record<CommandGroup, number>> = { Ações: 20, Achados: 4, Varreduras: 4 };
const MAX_RESULTS = 12;

export interface Command {
  readonly id: string;
  readonly group: CommandGroup;
  readonly label: string;
  readonly hint?: string | undefined;
  /** Termos que encontram o comando sem aparecer na tela. */
  readonly keywords?: string | undefined;
  readonly run: () => void;
}

export interface CommandResults {
  readonly shown: readonly Command[];
  /** Quantos ficaram de fora por falta de espaço. */
  readonly hidden: number;
}

export function searchCommands(commands: readonly Command[], query: string): CommandResults {
  const isPreview = query.trim() === '';
  const found = commands.filter((c) => matches([c.label, c.hint, c.keywords, c.group].join(' '), query));
  const shown = COMMAND_GROUPS.flatMap((group) => found.filter((c) => c.group === group).slice(0, isPreview ? PREVIEW[group] : MAX_RESULTS));
  return { shown, hidden: found.length - shown.length };
}
