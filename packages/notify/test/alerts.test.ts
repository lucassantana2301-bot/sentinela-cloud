import { describe, expect, it } from 'vitest';
import type { AttackPath, Finding, ScanResult, Severity, UnreadResource } from '@sentinela/core';
import { OWNER_MARK, RULE_CATALOG } from '@sentinela/core';
import type { Alert } from '@sentinela/notify';
import {
  asDemo,
  asLate,
  buildAlert,
  buildBlindAlert,
  buildCatchUpAlert,
  buildFailedScanAlert,
  buildFlappingAlert,
  buildSightAlert,
  buildStartAlert,
  buildStoppedAlert,
  buildTestAlert,
  UNRATED_ACCESS,
} from '@sentinela/notify';

/** Está em todo campo que descreve o ambiente. Se aparecer num aviso, algo privado vazou. */
const PRIVATE = 'PRIVADO';

const RULE = { critica: 'SEN-STO-001', alta: 'SEN-NET-002', media: 'SEN-LOG-001', baixa: 'SEN-STO-002' } as const;

function finding(id: string, severity: Severity, ruleId: string = RULE[severity]): Finding {
  return {
    id: `${PRIVATE}-${id}`,
    ruleId,
    severity,
    title: `${PRIVATE} título editado no arquivo`,
    detail: `${PRIVATE} 203.0.113.10 dona@example.com`,
    remediation: PRIVATE,
    nistControls: [PRIVATE],
    lgpdArticles: [PRIVATE],
    resource: { provider: 'gcp', kind: 'bucket', id: `//${PRIVATE}/${id}`, name: PRIVATE, location: PRIVATE },
  };
}

function path(id: string, severity: Severity = 'critica'): AttackPath {
  return {
    id: `${PRIVATE}-${id}`,
    title: PRIVATE,
    severity,
    impact: PRIVATE,
    steps: [
      { kind: 'internet', label: PRIVATE, detail: PRIVATE },
      { kind: 'bucket', label: PRIVATE, detail: PRIVATE },
    ],
    brokenBy: [PRIVATE],
  };
}

function scan(findings: readonly Finding[], attackPaths: readonly AttackPath[] = [], unread: readonly UnreadResource[] = []): ScanResult {
  return {
    scanId: PRIVATE,
    inventory: { provider: 'gcp', scope: `projects/${PRIVATE}`, collectedAt: PRIVATE, warnings: [PRIVATE], unread },
    findings,
    attackPaths,
  };
}

/** O recurso do achado não pôde ser lido. */
const lost = ({ resource }: Finding): UnreadResource => ({ id: resource.id, name: PRIVATE, kind: resource.kind, part: 'resource' });

const [critica, alta, media, baixa] = [
  finding('a', 'critica'),
  finding('b', 'alta'),
  finding('c', 'media'),
  finding('d', 'baixa'),
];

function alertFor(previous: ScanResult | undefined, current: ScanResult): Alert {
  const alert = buildAlert(previous, current);
  if (alert === null) throw new Error('esperava um aviso');
  return alert;
}

describe('quando avisar', () => {
  it.each<[string, ScanResult | undefined, ScanResult]>([
    ['nada mudou', scan([critica, alta], [path('1')]), scan([critica, alta], [path('1')])],
    ['surgiu só falha média ou baixa', scan([]), scan([media, baixa])],
    ['só falha média foi corrigida', scan([alta, media]), scan([alta])],
    ['primeira varredura sem nada grave', undefined, scan([media, baixa])],
    ['tudo limpo', scan([]), scan([])],
  ])('fica quieto: %s', (_name, previous, current) => {
    expect(buildAlert(previous, current)).toBeNull();
  });

  it.each<[string, ScanResult | undefined, ScanResult, Alert['urgency'], string]>([
    ['falha crítica nova', scan([alta]), scan([alta, critica]), 'alta', 'Novo: 1 falha crítica'],
    ['falhas altas novas', scan([]), scan([alta, finding('z', 'alta')]), 'alta', 'Novo: 2 falhas graves'],
    ['caminho novo sem achado grave novo', scan([alta]), scan([alta], [path('1', 'alta')]), 'alta', 'Novo: 1 caminho de ataque'],
    ['falhas altas que juntas formam um caminho crítico', scan([]), scan([alta, finding('z', 'alta')], [path('1')]), 'alta', 'Novo: 1 caminho de ataque'],
    ['falhas altas com um caminho também alto', scan([]), scan([alta, finding('z', 'alta')], [path('1', 'alta')]), 'alta', 'Novo: 2 falhas graves'],
    ['falha crítica que abre um caminho', scan([]), scan([critica], [path('1')]), 'alta', 'Novo: 1 falha crítica'],
    ['uma grave surge e outra é corrigida', scan([alta]), scan([critica]), 'alta', 'Novo: 1 falha crítica'],
    ['falha grave corrigida', scan([critica, alta]), scan([alta]), 'normal', 'Corrigido: 1 falha crítica'],
    ['caminho fechado', scan([alta], [path('1'), path('2')]), scan([alta]), 'normal', 'Fechado: 2 caminhos de ataque'],
    ['falha alta corrigida que fecha um caminho crítico', scan([alta], [path('1')]), scan([]), 'normal', 'Fechado: 1 caminho de ataque'],
    ['primeira varredura com algo grave', undefined, scan([critica, media]), 'alta', 'Aberto: 1 falha crítica'],
    ['primeira varredura só com caminho', undefined, scan([media], [path('1')]), 'alta', 'Aberto: 1 caminho de ataque'],
  ])('avisa: %s', (_name, previous, current, urgency, headline) => {
    expect(alertFor(previous, current)).toMatchObject({ urgency, title: headline });
  });
});

const titleOf = (ruleId: string): string => RULE_CATALOG.find(({ id }) => id === ruleId)?.title ?? '';

describe('texto', () => {
  it('lista as regras da mais grave para a menos grave e mostra a pontuação antes e depois', () => {
    const current = scan([alta, finding('e', 'alta'), critica, media], [path('1')]);
    expect(alertFor(scan([]), current).body).toBe(
      [
        'Pontuação: 100 → 56',
        `Crítica: ${titleOf('SEN-STO-001')}`,
        `Alta: ${titleOf('SEN-NET-002')} (2)`,
        'Caminhos de ataque novos: 1',
        'Sentinela: rode uma varredura no computador para ver onde.',
      ].join('\n'),
    );
  });

  it('na boa notícia, diz o que ainda falta', () => {
    const before = scan([critica, alta, finding('e', 'alta')], [path('1')]);
    expect(alertFor(before, scan([alta])).body).toContain('Segue aberto: 1 alta');
    expect(alertFor(before, scan([media])).body).toContain('Segue aberto: nada grave');
  });

  it('resume quando há regras demais para a tela bloqueada', () => {
    const everything = RULE_CATALOG.map(({ id, severity }) => finding(id, severity, id));
    const { body } = alertFor(undefined, scan(everything, [path('1')]));
    expect(body.split('\n').length).toBeLessThanOrEqual(8);
    expect(body).toMatch(/e mais \d+ regras/);
  });

  it('conta em horas a cegueira longa', () => {
    expect(buildSightAlert(20_000).body).toContain('Ficou 1 min');
    expect(buildSightAlert(6 * 60_000).body).toContain('Ficou 6 min');
    expect(buildSightAlert(155 * 60_000).body).toContain('Ficou 2 h 35 min');
    // Relógio que voltou durante a cegueira.
    expect(buildSightAlert(-5 * 60 * 60_000).body).toContain('Ficou um tempo sem verificar');
    expect(buildSightAlert(20_000).body).not.toContain('nada a fazer');
  });
});

describe('privacidade', () => {
  const unknownRule = finding('x', 'critica', `${PRIVATE}-regra`);
  const all = scan([critica, alta, media, baixa, unknownRule], [path('1'), path('2')]);

  it('nenhum aviso traz texto da varredura: nem nome, IP, e-mail, detalhe ou etapa do caminho', () => {
    const alerts = [
      alertFor(undefined, all),
      alertFor(scan([]), all),
      alertFor(all, scan([])),
      alertFor(all, scan([alta], [path('1')])),
      alertFor(scan([]), scan([], [path('1')])),
      buildBlindAlert(3),
      buildSightAlert(60_000),
      buildTestAlert(),
      buildFailedScanAlert(),
      buildStartAlert(all, true),
      buildCatchUpAlert(all),
      buildFlappingAlert({ open: { findings: [unknownRule], paths: [path('1')] }, closed: { findings: [critica], paths: [] } }, true),
      asLate(alertFor(undefined, all), 1),
      alertFor(all, scan([], [], [lost(critica), lost(alta)])),
      alertFor(scan([], [], [lost(critica)]), all),
    ];
    for (const alert of [...alerts, ...alerts.map(asDemo)]) {
      const text = `${alert.title}\n${alert.body}`;
      for (const secret of [PRIVATE, '203.0.113.10', '@example.com', 'projects/']) expect(text).not.toContain(secret);
    }
  });

  it('usa o título do catálogo, não o que veio no arquivo', () => {
    expect(alertFor(undefined, scan([critica])).body).toContain(titleOf('SEN-STO-001'));
    expect(alertFor(undefined, scan([unknownRule])).body).toContain('regra fora do catálogo');
  });
});

it('marca a demonstração no título e no corpo', () => {
  const alert = asDemo(alertFor(undefined, scan([critica])));
  expect(alert).toMatchObject({ title: expect.stringMatching(/^Demo\. Aberto/) as string, urgency: 'alta' });
  expect(alert.body).toContain('Demonstração com dados inventados');
});

describe('leitura incompleta', () => {
  const full = scan([critica, alta], [path('1')]);
  const nameless: UnreadResource = { id: '', name: '', part: 'resource' };

  it('o que não foi lido nunca vira corrigido, fechado ou nada grave', () => {
    expect(alertFor(full, scan([alta], [], [lost(critica), nameless]))).toEqual({
      title: 'Varredura incompleta',
      body: [
        // Sem seta, e sem subir: a crítica não foi corrigida, só não foi lida.
        'Pontuação: 70. Falta verificar 2 recursos, então ela pode mudar.',
        'Pode seguir aberto: 1 falha crítica, 1 caminho de ataque',
        'Sentinela: o motivo está na tela do computador.',
      ].join('\n'),
      urgency: 'alta',
    });
  });

  it('avisa uma vez só: o que já não era lido antes não se repete', () => {
    expect(buildAlert(scan([alta], [], [lost(critica)]), scan([alta], [], [lost(critica)]))).toBeNull();
    expect(buildAlert(scan([], [], [nameless]), scan([], [], [nameless]))).toBeNull();
    expect(alertFor(scan([], [], [nameless]), scan([], [], [nameless, nameless])).title).toBe('Varredura incompleta');
  });

  it('o que aparece quando a leitura volta está aberto, não é novo', () => {
    expect(alertFor(scan([], [], [lost(critica)]), scan([critica])).title).toBe('Aberto: 1 falha crítica');
  });

  it('avisa já na primeira varredura, mesmo sem nada grave no que foi lido', () => {
    expect(alertFor(undefined, scan([media], [], [lost(critica)])).title).toBe('Varredura incompleta');
  });

  it('conta a correção de verdade, sem prometer que não sobrou nada', () => {
    const { title, body } = alertFor(scan([critica], [], [lost(alta)]), scan([], [], [lost(alta)]));
    expect(title).toBe('Corrigido: 1 falha crítica');
    expect(body).toContain('Falta verificar 1 recurso');
    expect(body).not.toContain('→');
    expect(body).not.toContain('nada grave');
  });
});

describe('falha conhecida que piorou', () => {
  const ssh = { ...alta, exposes: ['SSH (22)'] };
  const sshAndRdp = { ...alta, exposes: ['RDP (3389)', 'SSH (22)'] };

  it('avisa quando abre mais coisa', () => {
    expect(alertFor(scan([ssh]), scan([sshAndRdp]))).toMatchObject({ title: 'Piorou: 1 falha grave', urgency: 'alta' });
    expect(buildAlert(scan([sshAndRdp]), scan([ssh]))).toBeNull();
  });

  it('avisa quando o caminho passa de alto a crítico', () => {
    const { title, body } = alertFor(scan([], [path('1', 'alta')]), scan([], [path('1')]));
    expect(title).toBe('Piorou: 1 caminho de ataque');
    expect(body).toContain('Falhas que, juntas');
  });

  it('põe no título o mais grave e conta o resto no corpo', () => {
    const { title, body } = alertFor(scan([ssh]), scan([sshAndRdp, critica]));
    expect(title).toBe('Novo: 1 falha crítica');
    expect(body).toContain('Piorou: 1 falha grave');
  });
});

describe('dono novo no projeto', () => {
  const owner = (name: string, severity: Severity): Finding => ({
    ...finding(name, severity, 'SEN-IAM-002'),
    exposes: [`${OWNER_MARK}user:${PRIVATE}-${name}@example.com`],
    resource: { provider: 'gcp', kind: 'project', id: `//${PRIVATE}/projeto`, name: PRIVATE },
  });

  it('é urgente mesmo com gravidade baixa, quando a dona antiga saiu, e não diz quem é', () => {
    const alert = alertFor(scan([owner('dona', 'baixa')]), scan([owner('outro', 'baixa')]));
    expect(alert).toMatchObject({ title: 'Novo dono no projeto', urgency: 'alta' });
    expect(alert.body).not.toContain(PRIVATE);
    expect(alert.body).toContain('trate como invasão');
  });

  it('não conta a mesma pessoa duas vezes e traz junto o resto do que surgiu', () => {
    const { title, body } = alertFor(scan([owner('dona', 'baixa')]), scan([owner('dona', 'alta'), owner('a', 'alta'), owner('b', 'alta'), critica]));
    expect(title).toBe('2 donos novos no projeto');
    expect(body).toContain('Novo: 1 falha crítica\n');
  });
});

it('fechar tudo menos uma porta é conserto, não alarme', () => {
  const firewall = { provider: 'gcp', kind: 'firewall', id: `//${PRIVATE}/fw`, name: PRIVATE } as const;
  const everything = { ...finding('tudo', 'critica', 'SEN-NET-001'), resource: firewall, exposes: ['tudo'] };
  const ssh = { ...alta, resource: firewall, exposes: ['SSH (22)'] };
  expect(alertFor(scan([everything]), scan([ssh]))).toMatchObject({ title: 'Corrigido: 1 falha crítica', urgency: 'normal' });
});

it('caminho que só encurtou é boa notícia, não caminho novo', () => {
  const point = (kind: 'internet' | 'instance' | 'project') => ({ kind, label: kind, detail: '' });
  const long: AttackPath = { ...path('longo'), steps: [point('internet'), point('instance'), point('project')] };
  const short: AttackPath = { ...path('curto', 'alta'), steps: [point('internet'), point('instance')] };
  expect(alertFor(scan([], [long]), scan([], [short]))).toMatchObject({ title: 'Encurtado: 1 caminho de ataque', urgency: 'normal' });
  expect(alertFor(scan([], [short]), scan([], [long]))).toMatchObject({ title: 'Novo: 1 caminho de ataque', urgency: 'alta' });
});

describe('títulos cabem em 32 caracteres, com e sem a marca da demonstração', () => {
  const many = (total: number, severity: Severity): Finding[] => Array.from({ length: total }, (_, i) => finding(`${severity}${i}`, severity));
  const paths = (total: number): AttackPath[] => Array.from({ length: total }, (_, i) => path(`p${i}`));

  it.each([1, 2, 12, 150])('com contagem %i', (total) => {
    const samples: (readonly [Finding[], AttackPath[]])[] = [
      [many(total, 'critica'), []],
      [many(total, 'alta'), []],
      [[], paths(total)],
    ];
    for (const [findings, attackPaths] of samples) {
      const open = scan(findings, attackPaths);
      const unknown = scan([], [], [...findings.map(lost), { id: '', name: '', part: 'resource' }]);
      const milder = scan(
        findings.map((item) => ({ ...item, severity: 'media' as const })),
        attackPaths.map((item) => ({ ...item, severity: 'alta' as const })),
      );
      const alerts = [alertFor(undefined, open), alertFor(scan([]), open), alertFor(open, scan([])), alertFor(milder, open), alertFor(unknown, open)];
      for (const { title, body } of alerts.flatMap((alert) => [alert, asDemo(alert)])) {
        expect(title.length).toBeLessThanOrEqual(32);
        expect(title).toMatch(/^(Demo\. )?(Novo|Piorou|Aberto|Corrigido|Fechado): \d+ (falhas? )?(críticas?|graves?|caminhos?( de ataque)?)$/);
        expect(body).toMatch(/^Pontuação: /);
      }
    }
  });

  it('nos avisos de situação', () => {
    const full = scan([], [], [lost(alta)]);
    const partial = { full, alert: alertFor(undefined, full) };
    const started = [buildStartAlert(partial.full, false), buildStartAlert(partial.full, true), buildStoppedAlert(), buildCatchUpAlert(partial.full)];
    const flapping = [true, false].map((ongoing) => buildFlappingAlert({ open: { findings: [], paths: [path('1')] }, closed: { findings: [], paths: [] } }, ongoing));
    const problems = [scan([critica]), scan(many(150, 'critica')), scan([], paths(12))].map((open) => alertFor(scan([]), open));
    const owners = { title: '12 donos novos no projeto', body: '', urgency: 'alta' as const };
    const late = [...problems, ...flapping, owners, partial.alert].map((alert) => asLate(alert, 2));
    for (const { title } of [...started, ...flapping, ...late, ...started.slice(0, 2).map(asDemo)]) expect(title.length).toBeLessThanOrEqual(32);
    for (const { title } of [buildTestAlert(), buildBlindAlert(3), buildSightAlert(1), buildFailedScanAlert(), partial.alert, asDemo(partial.alert), asDemo({ title: '2 donos novos no projeto', body: '', urgency: 'alta' })]) {
      expect(title.length).toBeLessThanOrEqual(32);
    }
  });
});

describe('quando a leitura volta', () => {
  it('diz a nota e o que faltava, sem seta', () => {
    const { body } = alertFor(scan([critica], [], [lost(alta)]), scan([alta]));
    expect(body).toMatch(/^Pontuação: 90\. Antes faltava ler 1 recurso\./);
  });
});

describe('aviso de início', () => {
  const owner = (who: string): Finding => ({ ...finding(who, 'baixa', 'SEN-IAM-002'), exposes: [`${OWNER_MARK}user:${PRIVATE}-${who}`] });

  it('conta quem é dono e o que está aberto, mesmo com o dono em gravidade baixa', () => {
    const { title, body, urgency } = buildStartAlert(scan([owner('a'), owner('b'), critica], [path('1')]), true);
    expect({ title, urgency }).toEqual({ title: 'Vigia recomeçou do zero', urgency: 'normal' });
    expect(body).toContain('Hoje, 2 pessoas ou grupos são donos do projeto. Confira se você reconhece.');
    expect(body).toContain(`Crítica: ${titleOf('SEN-STO-001')}\nCaminhos de ataque abertos: 1`);
  });

  it('só diz "nada grave" quando leu tudo', () => {
    expect(buildStartAlert(scan([owner('a')]), false).body).toContain('Nada grave aberto.\nHoje, 1 pessoa ou grupo é dono');
    expect(buildStartAlert(scan([], [], [lost(critica)]), false).body).not.toContain('Nada grave');
  });
});

describe('acesso que o Sentinela não sabe avaliar', () => {
  const withRole = (...roles: string[]): ScanResult => {
    const base = scan([]);
    return { ...base, inventory: { ...base.inventory, warnings: roles.map((role) => `${UNRATED_ACCESS} (${PRIVATE}/${role}): confira.`) } };
  };

  it('avisa quando surge, sem dizer qual, e não repete', () => {
    const { title, body } = alertFor(withRole('a'), withRole('a', 'b'));
    expect(title).toBe('1 acesso sem avaliação');
    expect(body).toContain('1 acesso que o Sentinela não sabe avaliar');
    expect(body).not.toContain(PRIVATE);
    expect(buildAlert(withRole('a'), withRole('a'))).toBeNull();
  });
});
