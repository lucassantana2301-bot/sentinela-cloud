import { execFileSync, spawnSync } from 'node:child_process';
import type { Finding, Inventory, RuleId } from '@sentinela/core';
import { evaluate, RULE_CATALOG } from '@sentinela/core';
import { describe, expect, it } from 'vitest';
import type { Remediation, RemediationTarget } from '../src/remediation.js';
import { quoteHcl, quoteShell, REMEDIATION_NOTICE, remediationFor, remediationForFinding } from '../src/remediation.js';
import { DEFAULT_ACCOUNT, bucket, database, EVERYTHING, firewall, grant, inventory, machine, publicMachine, ref, tcp } from './builders.js';

const RULE_IDS: readonly RuleId[] = RULE_CATALOG.map(({ id }) => id);
const PROJECT_ID = 'loja-teste-123';

/** Valores válidos, mas os mais chatos que o formato do Google permite. */
const TARGET = {
  project: PROJECT_ID,
  member: "user:maria.d'avila+ti@example.com",
  role: 'roles/editor',
  bucket: 'loja_fotos.example.com',
  publicGrants: [{ member: 'allUsers', role: 'roles/storage.objectViewer' }],
  instance: 'loja-web-1',
  zone: 'southamerica-east1-b',
  firewallRule: 'libera-ssh',
  database: 'loja-pedidos',
  serviceAccount: DEFAULT_ACCOUNT,
  keyId: 'b4f1037aeef9ab37deee9b4f1037aeef9ab37dee',
  allowedRange: '203.0.113.0/24',
  port: 443,
} satisfies RemediationTarget;

const PAYLOADS = [
  "x'; touch /tmp/invadido; '",
  'x"; touch /tmp/invadido; "',
  'x; touch /tmp/invadido',
  '$(touch /tmp/invadido)',
  '`touch /tmp/invadido`',
  'x\ntouch /tmp/invadido',
  'x\r\ntouch /tmp/invadido',
  'x\n',
  '${file("/etc/passwd")}',
  '%{ if true }x%{ endif }',
  '"\n}\nresource "null_resource" "x" {',
  'x --impersonate-service-account=y',
  '--quiet',
  '../../outro',
  'x\u0000y',
  'x\u202ey',
  'a'.repeat(5000),
  '',
];

/** Envolve o ataque no formato certo do campo, para testar o miolo e não só o começo. */
const DISGUISES: readonly ((payload: string) => string)[] = [
  (p) => `user:${p}@example.com`,
  (p) => `user:ana@example.com${p}`,
  (p) => `principal://iam.googleapis.com/${p}`,
  (p) => `roles/${p}`,
  (p) => `projects/${p}/roles/leitor`,
  (p) => `203.0.113.0/24${p}`,
];

const steps = ({ gcloud, undo, verify }: Remediation) => [...gcloud, ...undo.steps, verify];
const allText = (fix: Remediation): string => [...steps(fix).map(({ command }) => command), fix.terraform.code].join('\n');
const commandsOf = (ruleId: RuleId, target: RemediationTarget = TARGET): string =>
  remediationFor(ruleId, target)
    .gcloud.map(({ command }) => command)
    .join('\n');

/** Roda o texto num bash em que `gcloud` só devolve, um por linha, os argumentos que recebeu. */
function argumentsSeenByGcloud(command: string): string[] {
  // Sem PATH: se a citação falhar, o ataque não acha programa para rodar.
  const script = `PATH=\ngcloud() { printf '%s\\0' "$@"; }\n${command}`;
  return execFileSync('bash', ['--noprofile', '--norc', '-c', script], { encoding: 'utf8' })
    .split('\0')
    .slice(0, -1);
}

describe('conteúdo', () => {
  it.each(RULE_IDS)('%s explica como aplicar, o risco, como desfazer e como conferir', (ruleId) => {
    const fix = remediationFor(ruleId, TARGET);
    expect(fix.ruleId).toBe(ruleId);
    expect(fix.gcloud.length).toBeGreaterThan(0);
    expect(fix.undo.steps.length).toBeGreaterThan(0);
    for (const { command } of steps(fix)) expect(command).toMatch(/^(?:gcloud|jq|diff) /);
    for (const text of [fix.risk, fix.undo.note, fix.verify.expected, fix.terraform.note]) expect(text).not.toBe('');
    expect(fix.terraform.code).toMatch(/^(?:# )?resource "google_/m);
  });

  it.each(RULE_IDS)('%s não manda abrir nada para a internet', (ruleId) => {
    const { gcloud, terraform } = remediationFor(ruleId, TARGET);
    const text = [...gcloud.map(({ command }) => command), terraform.code].join('\n');
    expect(text.replace(/#.*/g, '')).not.toMatch(/0\.0\.0\.0\/0|::\/0/);
    expect(text).not.toMatch(/add-iam-policy-binding[^\n]*(?:\\\n[^\n]*)*--member=all(?:Authenticated)?Users/);
  });

  it('avisa que ligar registros e backups é cobrado', () => {
    for (const ruleId of ['SEN-NET-005', 'SEN-SQL-003', 'SEN-LOG-001'] as const) {
      expect(remediationFor(ruleId, TARGET).cost).toMatch(/cobra/);
    }
  });

  it('não promete que tirar o IP sai de graça: IP fixo solto continua cobrado, e mais caro', () => {
    const { cost, undo } = remediationFor('SEN-NET-003', TARGET);
    expect(cost).toMatch(/IP for fixo.*continua cobrado.*mais caro.*gcloud compute addresses delete/);
    expect(undo.note).toContain('é cobrado');
    expect(RULE_CATALOG.find(({ id }) => id === 'SEN-NET-003')?.remediation).toContain('IP fixo');
  });

  it.each(RULE_IDS)('%s não diz que algo é de graça nem escreve preço, que envelhece', (ruleId) => {
    const { cost, risk, undo, gcloud, ifCompromised = '' } = remediationFor(ruleId, TARGET);
    const text = [cost ?? '', risk, undo.note, ifCompromised, ...[...gcloud, ...undo.steps].map(({ note }) => note)].join('\n');
    expect(text).not.toMatch(/não gera cobrança|não (?:é|será) cobrad|de graça|gratuit[oa]s?\b(?! do Cloud Logging)|sem custo|US\$|R\$/i);
  });

  it.each(['SEN-VM-001', 'SEN-VM-003'] as const)('%s só religa a máquina que estava ligada, e avisa do custo e da exposição', (ruleId) => {
    const { gcloud, undo, cost } = remediationFor(ruleId, TARGET);
    for (const list of [gcloud, undo.steps]) {
      expect(list.find(({ command }) => command.includes('instances stop'))?.note).toContain('Anote se ela está ligada');
      expect(list.at(-1)?.command).toContain('instances start');
      expect(list.at(-1)?.note).toMatch(/^Só se ela estava ligada antes: .*volta a ser cobrada.*internet/);
    }
    expect(cost).toMatch(/cobra/);
  });

  it('SEN-VM-001 manda conferir o firewall que mira a conta antiga antes de qualquer mudança', () => {
    const { gcloud, terraform } = remediationFor('SEN-VM-001', TARGET);
    const readOnly = /^gcloud [a-z -]+ (?:list|describe)\b/;
    const firstChange = gcloud.findIndex(({ command }) => !readOnly.test(command));
    const warning = gcloud.findIndex(({ note }) => /bloque.*conta antiga.*conta nova.*simulação não conta/.test(note));
    expect(warning).toBeGreaterThanOrEqual(0);
    expect(warning).toBeLessThan(firstChange);
    expect(gcloud[warning]?.command).toContain('gcloud compute firewall-rules list');
    expect(gcloud[warning]?.command).toContain(`--filter=targetServiceAccounts:${DEFAULT_ACCOUNT}`);
    expect(terraform.note).toContain('target_service_accounts');
  });

  it('só apaga a chave depois de desativar', () => {
    const [first, second] = remediationFor('SEN-IAM-004', TARGET).gcloud;
    expect(first?.command).toContain('keys disable');
    expect(second?.command).toContain('keys delete');
    expect(second?.note).toContain('não tem volta');
  });

  it('dá o papel específico antes de retirar o amplo', () => {
    for (const ruleId of ['SEN-IAM-002', 'SEN-IAM-003', 'SEN-IAM-005'] as const) {
      const text = commandsOf(ruleId);
      expect(text.indexOf('add-iam-policy-binding')).toBeGreaterThan(-1);
      expect(text.indexOf('add-iam-policy-binding')).toBeLessThan(text.indexOf('remove-iam-policy-binding'));
    }
  });
});

/** O conserto normal é para corrigir com calma. Com alguém dentro, alguns passos dele atrapalham. */
describe('se há sinal de invasão', () => {
  it.each<[RuleId, RegExp]>([
    ['SEN-IAM-002', /Não reconhece.*Pule o passo que dá o papel específico.*agora/],
    ['SEN-IAM-003', /Não reconhece.*Pule o passo que dá o papel específico.*agora/],
    ['SEN-IAM-004', /Desative também a conta de serviço/],
    ['SEN-IAM-005', /Não reconhece.*Pule o passo que dá o papel.*agora/],
    ['SEN-NET-001', /já está conectado continua/],
    ['SEN-NET-002', /já está conectado continua/],
    ['SEN-NET-004', /já está conectado continua/],
    ['SEN-VM-001', /memória.*Copie o disco.*não religue/],
    ['SEN-VM-003', /memória.*Copie o disco.*não religue/],
    ['SEN-SQL-001', /já está conectado continua.*reiniciar/],
    ['SEN-STO-001', /10 minutos.*cópias/],
  ])('%s diz o que muda', (ruleId, expected) => {
    expect(remediationFor(ruleId, TARGET).ifCompromised).toMatch(expected);
  });

  it('não aparece onde o conserto normal já serve', () => {
    expect(remediationFor('SEN-SQL-003', TARGET).ifCompromised).toBeUndefined();
    expect(remediationFor('SEN-LOG-001', TARGET).ifCompromised).toBeUndefined();
  });

  it('o conserto normal também avisa de quem já está conectado e do prazo do bucket', () => {
    expect(remediationFor('SEN-NET-002', TARGET).risk).toContain('Conexões já abertas continuam');
    expect(remediationFor('SEN-SQL-001', TARGET).risk).toContain('Conexões já abertas continuam');
    expect(remediationFor('SEN-STO-001', TARGET).risk).toContain('10 minutos');
  });

  it('o aviso geral manda fechar primeiro numa emergência e não desfazer', () => {
    expect(REMEDIATION_NOTICE).toMatch(/feche primeiro pelo gcloud.*não use os passos de desfazer/);
  });

  it('com uma só pessoa dona, o primeiro passo manda parar', () => {
    expect(remediationFor('SEN-IAM-002', TARGET).gcloud[0]?.note).toContain('pare aqui');
    expect(remediationFor('SEN-IAM-003', TARGET).gcloud[0]?.note).not.toContain('pare aqui');
  });
});

describe('SEN-IAM-005: onde dar a permissão', () => {
  const fixOf = (role: string) => remediationFor('SEN-IAM-005', { ...TARGET, role });

  it.each(['serviceAccountTokenCreator', 'serviceAccountUser', 'serviceAccountAdmin', 'serviceAccountKeyAdmin', 'workloadIdentityUser'])(
    'roles/iam.%s pode ser dado só na conta de serviço',
    (name) => {
      const { gcloud, terraform } = fixOf(`roles/iam.${name}`);
      expect(gcloud[0]?.command).toContain('gcloud iam service-accounts add-iam-policy-binding EMAIL_DA_CONTA_ALVO');
      expect(gcloud[0]?.command).toContain(`--role=roles/iam.${name}`);
      expect(terraform.code).toContain('google_service_account_iam_member');
    },
  );

  it.each(['roles/securitycenter.admin', 'roles/assuredoss.admin', 'roles/iam.admin', 'roles/iam.devOps', 'roles/cloudfunctions.serviceAgent'])(
    '%s não é papel de conta de serviço: troca por um específico',
    (role) => {
      const fix = fixOf(role);
      expect(allText(fix)).not.toContain('service-accounts add-iam-policy-binding');
      expect(allText(fix)).not.toContain('google_service_account_iam_member');
      expect(fix.gcloud[1]?.command).toContain('--role=PAPEL_ESPECIFICO');
      expect(fix.gcloud.at(-1)?.command).toContain('remove-iam-policy-binding');
      expect(fix.gcloud.at(-1)?.command).toContain(`--role=${role}`);
      expect(fix.ifCompromised).toMatch(/Pule o passo que dá o papel/);
    },
  );
});

describe('marcadores', () => {
  it.each(RULE_IDS)('%s declara todo marcador que sobra no texto', (ruleId) => {
    for (const target of [TARGET, {}]) {
      const fix = remediationFor(ruleId, target);
      const known = ['ENCRYPTED_ONLY', 'ALLOW_UNENCRYPTED_AND_ENCRYPTED', 'IPV4_ONLY', 'DATA_READ', 'DATA_WRITE', 'EXCLUDE_ALL_METADATA'];
      const found = new Set((allText(fix).match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g) ?? []).filter((word) => !known.includes(word)));
      expect(new Set(fix.placeholders.map(({ marker }) => marker))).toEqual(found);
    }
  });

  it('com tudo conhecido, o texto sai pronto', () => {
    expect(remediationFor('SEN-STO-002', TARGET).gcloud[0]?.command).toBe(
      'gcloud storage buckets update gs://loja_fotos.example.com \\\n  --public-access-prevention',
    );
    expect(remediationFor('SEN-IAM-001', { ...TARGET, member: 'allUsers' }).placeholders).toEqual([]);
  });

  it('sem saber o bucket, usa um marcador que o Google recusa', () => {
    const { gcloud, placeholders } = remediationFor('SEN-STO-002');
    expect(gcloud[0]?.command).toContain('gs://NOME_DO_BUCKET');
    expect(placeholders.map(({ marker }) => marker)).toContain('NOME_DO_BUCKET');
  });
});

describe('valores hostis', () => {
  // Disfarçado de e-mail, "--quiet" vira um nome válido e inofensivo: sozinho ele continua na lista.
  const harmless = /^[\w./-]*$/;
  const attacks = PAYLOADS.flatMap((payload) => [
    payload,
    ...(harmless.test(payload) ? [] : DISGUISES.map((disguise) => disguise(payload))),
  ]);

  it.each(RULE_IDS)('%s troca todo valor fora do formato por marcador', (ruleId) => {
    const clean = remediationFor(ruleId);
    for (const attack of attacks) {
      const hostile: RemediationTarget = {
        project: attack,
        member: attack,
        role: attack,
        bucket: attack,
        publicGrants: [{ member: attack, role: 'roles/viewer' }, { member: 'allUsers', role: attack }],
        instance: attack,
        zone: attack,
        firewallRule: attack,
        database: attack,
        serviceAccount: attack,
        keyId: attack,
        allowedRange: attack,
        port: Number.NaN,
      };
      expect(remediationFor(ruleId, hostile)).toEqual(clean);
    }
  });

  it('recusa faixa que é quase a internet inteira e porta que não existe', () => {
    for (const allowedRange of ['0.0.0.0/0', '0.0.0.0/1', '128.0.0.0/1', '::/0', '8.0.0.0/8', '192.0.0.0/8', '999.0.0.1/24', '10.0.0.0/33', '10.0.0.0']) {
      expect(commandsOf('SEN-NET-004', { ...TARGET, allowedRange })).toContain('FAIXA_DE_IP');
    }
    for (const port of [0, -1, 65_536, 1.5, Number.POSITIVE_INFINITY]) {
      expect(commandsOf('SEN-NET-001', { ...TARGET, port })).toContain('tcp:PORTA_NECESSARIA');
    }
  });

  it('aceita os formatos legítimos menos comuns', () => {
    const members = [
      'allAuthenticatedUsers',
      'group:time-dados@example.com',
      'domain:example.com',
      'serviceAccount:app@loja-teste-123.iam.gserviceaccount.com',
      'serviceAccount:loja-teste-123.svc.id.goog[producao/loja]',
      'principalSet://iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/gh/attribute.repository/org/repo',
      'principalSet://iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/gh/*',
    ];
    for (const member of members) {
      const revoke = remediationFor('SEN-IAM-002', { ...TARGET, member }).gcloud.at(-1)?.command ?? '';
      expect(argumentsSeenByGcloud(revoke)).toContain(`--member=${member}`);
    }
    for (const role of ['projects/loja-teste-123/roles/Leitor_1.a', 'organizations/123/roles/leitor']) {
      expect(commandsOf('SEN-IAM-002', { ...TARGET, role })).toContain(`--role=${role}`);
    }
    expect(commandsOf('SEN-VM-003', { ...TARGET, zone: 'us-central1-ai1a' })).toContain('--zone=us-central1-ai1a');
    // Projeto antigo ligado a domínio: o e-mail da conta nova não segue o formato comum.
    const old = commandsOf('SEN-VM-001', { ...TARGET, project: 'example.com:loja-antiga' });
    expect(old).toContain('--project=example.com:loja-antiga');
    expect(old).toContain('serviceAccount:EMAIL_DA_CONTA_NOVA');
  });
});

describe('citação', () => {
  it('no shell, qualquer texto chega inteiro e nada é executado', () => {
    for (const value of [...PAYLOADS, "'", "''", '\\', '*', '~', '!!', '# x', '-n'].filter((p) => p !== '' && !p.includes('\0'))) {
      expect(argumentsSeenByGcloud(`gcloud ${quoteShell(value)}`)).toEqual([value]);
    }
    expect(argumentsSeenByGcloud(`gcloud ${quoteShell('')}`)).toEqual(['']);
  });

  it('em HCL, neutraliza aspas, quebra de linha e modelos', () => {
    expect(quoteHcl('a"b')).toBe('"a\\"b"');
    expect(quoteHcl('a\\')).toBe('"a\\\\"');
    expect(quoteHcl('a\nb\r\t\0')).toBe('"a\\nb\\r\\t\\u0000"');
    expect(quoteHcl('${file("x")}')).toBe('"$${file(\\"x\\")}"');
    expect(quoteHcl('%{ if true }')).toBe('"%%{ if true }"');
    expect(quoteHcl("R$ 5 e 10% d'água")).toBe(`"R$ 5 e 10% d'água"`);
  });

  it.each(RULE_IDS)('%s: o gcloud recebe os valores exatos', (ruleId) => {
    for (const { command } of steps(remediationFor(ruleId, TARGET)).filter((step) => step.command.startsWith('gcloud '))) {
      // Só o redirecionamento para arquivo sai: o que importa aqui são os argumentos.
      const args = argumentsSeenByGcloud(command.replace(/ > politica-\w+\.json$/, ''));
      for (const arg of args) expect(arg).toMatch(/^[^\n]+$/);
      const member = args.find((arg) => arg.startsWith('--member=user:'));
      if (member !== undefined) expect(member).toBe(`--member=${TARGET.member}`);
    }
  });
});

describe('a partir do achado', () => {
  const at = (path: string) => `//compute.googleapis.com/projects/${PROJECT_ID}/${path}`;
  const project = { ...ref('project', PROJECT_ID), id: `//cloudresourcemanager.googleapis.com/projects/${PROJECT_ID}` };
  const vm = { ...ref('instance', 'web'), id: at('zones/us-central1-a/instances/web') };
  const rule = (name: string) => ({ ...ref('firewall', name), id: at(`global/firewalls/${name}`) });
  const db = { ...ref('database', 'pedidos'), id: `//cloudsql.googleapis.com/projects/${PROJECT_ID}/instances/pedidos` };

  /** Uma falha de cada regra. */
  const EVERY_FLAW: Inventory = inventory({
    grants: [
      grant('allUsers', 'public', { resource: project }),
      grant('user:ana@example.com', 'user', { resource: project, role: 'roles/owner', broadRole: true }),
      grant(`serviceAccount:${DEFAULT_ACCOUNT}`, 'default-service-account', { resource: project, role: 'roles/editor', broadRole: true }),
      grant('group:ti@example.com', 'group', { resource: project, role: 'roles/iam.serviceAccountUser' }),
    ],
    instances: [
      publicMachine('web', {
        resource: vm,
        serialPortEnabled: true,
        secureBoot: false,
        identity: { email: DEFAULT_ACCOUNT, isDefault: true, fullScope: true },
      }),
      machine('interna'),
    ],
    firewallRules: [
      firewall('libera-tudo', { resource: rule('libera-tudo'), allows: [EVERYTHING], logged: false }),
      firewall('libera-ssh', { resource: rule('libera-ssh'), allows: [tcp(22, 5432)] }),
    ],
    buckets: [
      bucket('fotos', {
        publicGrants: [
          { member: 'allUsers', role: 'roles/storage.objectViewer' },
          { member: 'allAuthenticatedUsers', role: 'roles/storage.legacyBucketReader' },
        ],
        publicAccessPrevention: 'not-enforced',
        uniformAccess: false,
      }),
    ],
    databases: [
      database('pedidos', {
        resource: db,
        hasPublicIp: true,
        authorizedRanges: ['0.0.0.0/0'],
        requiresTls: false,
        automaticBackups: false,
      }),
    ],
    serviceAccountKeys: [
      {
        resource: {
          ...ref('service-account-key', 'app/b4f1037a'),
          id: `//iam.googleapis.com/projects/${PROJECT_ID}/serviceAccounts/123456789012/keys/${TARGET.keyId}`,
        },
        email: `app@${PROJECT_ID}.iam.gserviceaccount.com`,
        createdAt: '2025-01-01T00:00:00.000Z',
      },
    ],
    auditLogging: [{ resource: project, dataAccessLogged: false }],
  });

  const findings = evaluate(EVERY_FLAW);
  const fixFor = (ruleId: RuleId, extra?: RemediationTarget): Remediation => {
    const finding = findings.find((f) => f.ruleId === ruleId);
    const fix = finding && remediationForFinding(finding, extra);
    if (fix === undefined) throw new Error(`sem conserto para ${ruleId}`);
    return fix;
  };

  /** O que a varredura não tem como saber, ou que a pessoa anota antes de mudar. */
  const LEFT_TO_PERSON = [
    'PAPEL_ESPECIFICO',
    'EMAIL_DA_CONTA_ALVO',
    'NOME_DA_CONTA',
    'FAIXA_DE_IP',
    'PORTA_NECESSARIA',
    'ORIGEM_ANTERIOR',
    'PORTAS_ANTERIORES',
    'REDES_ANTERIORES',
    'NOME_NO_TERRAFORM',
  ];

  it.each(RULE_IDS)('%s preenche tudo o que a varredura sabe', (ruleId) => {
    const pending = fixFor(ruleId).placeholders.map(({ marker }) => marker);
    expect(pending.filter((marker) => !LEFT_TO_PERSON.includes(marker))).toEqual([]);
  });

  it('usa a pessoa, o papel, a chave e as permissões do próprio achado', () => {
    expect(fixFor('SEN-IAM-002').gcloud.at(-1)?.command).toBe(
      `gcloud projects remove-iam-policy-binding ${PROJECT_ID} \\\n  --member=user:ana@example.com \\\n  --role=roles/owner`,
    );
    expect(allText(fixFor('SEN-IAM-004'))).toContain(`keys disable ${TARGET.keyId}`);
    expect(allText(fixFor('SEN-STO-001'))).toContain('--member=allAuthenticatedUsers \\\n  --role=roles/storage.legacyBucketReader');
    expect(allText(fixFor('SEN-VM-001'))).toContain(`--service-account=${DEFAULT_ACCOUNT}`);
  });

  it('entende também o texto dos arquivos gerados antes da versão 2', () => {
    const old = (ruleId: RuleId, detail: string): string => {
      const finding = findings.find((f) => f.ruleId === ruleId);
      return allText(remediationForFinding({ ...(finding as Finding), detail }) as Remediation);
    };
    expect(old('SEN-IAM-004', 'Chave de app@example.com criada há 100 dias.')).toContain('--iam-account=app@example.com');
    expect(old('SEN-STO-001', 'Aberto para allUsers (roles/storage.admin).')).toContain('--role=roles/storage.admin');
  });

  it('aceita o que a pessoa digitou', () => {
    const command = fixFor('SEN-NET-001', { allowedRange: '203.0.113.0/24', port: 443 }).gcloud.at(-1)?.command;
    expect(command).toContain('--allow=tcp:443 \\\n  --source-ranges=203.0.113.0/24');
  });

  it('não inventa conserto para regra desconhecida nem para outra nuvem', () => {
    const [finding] = findings as [Finding, ...Finding[]];
    for (const ruleId of ['SEN-XXX-999', 'constructor', '__proto__', '']) {
      expect(remediationForFinding({ ...finding, ruleId })).toBeUndefined();
    }
    expect(remediationForFinding({ ...finding, resource: { ...finding.resource, provider: 'aws' } })).toBeUndefined();
  });

  it('arquivo adulterado não passa texto hostil adiante', () => {
    for (const finding of findings) {
      const evil = '$(touch /tmp/invadido)';
      const fix = remediationForFinding({
        ...finding,
        resource: { ...finding.resource, name: evil, id: `//x/projects/${evil}/zones/${evil}/keys/${evil}` },
        detail: `${evil} tem o papel ${evil}, que. Chave de ${evil} criada . allUsers (${evil})`,
      });
      expect(allText(fix as Remediation)).not.toContain('touch');
    }
  });
});

/** O passo mais delicado: grava a política inteira do projeto. */
describe.skipIf(spawnSync('jq', ['--version']).status !== 0)('SEN-LOG-001 na política real', () => {
  const run = (command: string | undefined, files: Readonly<Record<string, unknown>>): unknown => {
    const program = /'([^']+)'/.exec(command ?? '')?.[1] ?? '';
    // O conteúdo entra por argumento, sem gravar arquivo.
    const before = JSON.stringify([files['before']]);
    return JSON.parse(execFileSync('jq', ['--argjson', 'before', before, program], { input: JSON.stringify(files['input']), encoding: 'utf8' }));
  };
  const access = { bindings: [{ role: 'roles/owner', members: ['user:ana@example.com'] }], etag: 'BwX=', version: 1 };
  const { gcloud, undo } = remediationFor('SEN-LOG-001', TARGET);
  const enable = (input: unknown) => run(gcloud[1]?.command, { input });

  it('liga os dois registros sem tocar em quem tem acesso', () => {
    expect(enable(access)).toEqual({
      ...access,
      auditConfigs: [{ service: 'allServices', auditLogConfigs: [{ logType: 'DATA_READ' }, { logType: 'DATA_WRITE' }] }],
    });
  });

  it('mantém o que já era registrado e as exceções', () => {
    const other = { service: 'storage.googleapis.com', auditLogConfigs: [{ logType: 'DATA_READ' }] };
    const read = { logType: 'DATA_READ', exemptedMembers: ['user:robo@example.com'] };
    const auditConfigs = [other, { service: 'allServices', auditLogConfigs: [{ logType: 'ADMIN_READ' }, read] }];
    expect(enable({ ...access, auditConfigs })).toEqual({
      ...access,
      auditConfigs: [other, { service: 'allServices', auditLogConfigs: [{ logType: 'ADMIN_READ' }, read, { logType: 'DATA_WRITE' }] }],
    });
  });

  it('com contas isentas no achado, tira as isenções dos dois registros e só delas', () => {
    const exempted = remediationFor('SEN-LOG-001', { ...TARGET, clearExemptions: true });
    const list = { exemptedMembers: ['user:robo@example.com'] };
    const auditConfigs = [
      { service: 'storage.googleapis.com', auditLogConfigs: [{ logType: 'DATA_READ', ...list }] },
      { service: 'sem.lista' },
      { service: 'allServices', auditLogConfigs: [{ logType: 'ADMIN_READ', ...list }, { logType: 'DATA_READ', ...list }] },
    ];
    expect(run(exempted.gcloud[1]?.command, { input: { ...access, auditConfigs } })).toEqual({
      ...access,
      auditConfigs: [
        { service: 'storage.googleapis.com', auditLogConfigs: [{ logType: 'DATA_READ' }] },
        { service: 'sem.lista' },
        { service: 'allServices', auditLogConfigs: [{ logType: 'ADMIN_READ', ...list }, { logType: 'DATA_READ' }, { logType: 'DATA_WRITE' }] },
      ],
    });
    const [finding] = evaluate(inventory({ auditLogging: [{ resource: ref('project', 'p'), dataAccessLogged: true, exemptMembers: ['user:robo@example.com'] }] }));
    expect(finding && remediationForFinding(finding)?.gcloud[1]?.command).toBe(exempted.gcloud[1]?.command);
  });

  it('desfazer volta os registros e preserva os acessos dados depois', () => {
    const now = { bindings: [{ role: 'roles/viewer', members: ['user:novo@example.com'] }], etag: 'BwY=', auditConfigs: [{ service: 'allServices' }] };
    expect(run(undo.steps[1]?.command, { input: now, before: access })).toEqual({ ...now, auditConfigs: [] });
  });
});
