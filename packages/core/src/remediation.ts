import type { RuleId } from './catalog.js';
import type { Finding } from './finding.js';
import type { Format } from './snippets.js';
import { format, hcl, isRestrictedRange, quoteShell } from './snippets.js';

export { quoteHcl, quoteShell } from './snippets.js';

/**
 * Conserto pronto para copiar. O Sentinela só mostra o texto: quem decide e executa é a pessoa.
 *
 * Os valores do ambiente podem ser hostis: vêm de nomes que qualquer um com acesso ao projeto escolhe, ou de
 * um arquivo aberto no painel. Por isso só entra no texto o que tem o formato que o Google aceita, sempre
 * citado para o shell ou para HCL. O que não passa vira um marcador em maiúsculas, que o Google recusa.
 */

export interface RemediationTarget {
  readonly project?: string;
  readonly member?: string;
  readonly role?: string;
  readonly bucket?: string;
  readonly publicGrants?: readonly PublicGrant[];
  readonly instance?: string;
  readonly zone?: string;
  readonly firewallRule?: string;
  readonly database?: string;
  /** E-mail da conta de serviço que a máquina usa ou que é dona da chave. */
  readonly serviceAccount?: string;
  readonly keyId?: string;
  /** Faixa IPv4 que deve continuar com acesso, ex.: 203.0.113.0/24. */
  readonly allowedRange?: string;
  /** Porta TCP que deve continuar aberta. */
  readonly port?: number;
  /** Há contas isentas do registro de auditoria: o conserto também tira as isenções. */
  readonly clearExemptions?: boolean;
}

interface PublicGrant {
  readonly member: string;
  readonly role: string;
}

export interface CommandStep {
  readonly note: string;
  /** Para bash ou zsh, como no Cloud Shell. Não serve para o Prompt de Comando nem para o PowerShell. */
  readonly command: string;
}

export interface TerraformFix {
  /** `add`: colar como está. `edit`: juntar ao bloco que já existe. `delete`: apagar o bloco mostrado. */
  readonly action: 'add' | 'edit' | 'delete';
  readonly note: string;
  readonly code: string;
}

export interface Remediation {
  readonly ruleId: RuleId;
  /** Em ordem. Cada passo é copiado e conferido antes do próximo. */
  readonly gcloud: readonly CommandStep[];
  readonly terraform: TerraformFix;
  /** O que pode parar de funcionar. */
  readonly risk: string;
  /**
   * O que muda se houver sinal de que alguém já entrou. O resto do conserto é para corrigir com calma, e parte dele
   * atrapalharia: dá papel novo a quem deveria sair, ou apaga prova. Ausente quando o conserto serve do mesmo jeito.
   */
  readonly ifCompromised?: string;
  /** Presente quando aplicar pode gerar cobrança. */
  readonly cost?: string;
  readonly undo: { readonly note: string; readonly steps: readonly CommandStep[] };
  readonly verify: { readonly command: string; readonly expected: string };
  /** Marcadores que a pessoa precisa trocar antes de usar. */
  readonly placeholders: readonly { readonly marker: Marker; readonly meaning: string }[];
}

export const REMEDIATION_NOTICE =
  'O Sentinela só mostra o texto; quem executa é você. Rode no Cloud Shell, um passo por vez, e troque o que ' +
  'estiver em MAIÚSCULAS_COM_TRAÇO. Se o recurso foi criado pelo Terraform, corrija no Terraform: um conserto ' +
  'feito só pelo gcloud é desfeito na próxima aplicação. Se alguém já entrou, feche primeiro pelo gcloud, leve ao ' +
  'Terraform em seguida e não use os passos de desfazer. Depois, faça uma nova varredura para confirmar.';

const MARKERS = {
  ID_DO_PROJETO: 'ID do projeto',
  MEMBRO_DO_IAM: 'quem tem o acesso, com o tipo na frente, como user:ana@example.com',
  PAPEL_ATUAL: 'papel que será retirado, como roles/editor',
  PAPEL_ESPECIFICO: 'papel só com o que a pessoa ou o programa usa, como roles/storage.objectViewer',
  NOME_DO_BUCKET: 'nome do bucket, sem gs://',
  NOME_DA_MAQUINA: 'nome da máquina virtual',
  ZONA_DA_MAQUINA: 'zona da máquina, como us-central1-a',
  NOME_DA_REGRA: 'nome da regra de firewall',
  NOME_DO_BANCO: 'nome da instância do Cloud SQL',
  EMAIL_DA_CONTA: 'e-mail da conta de serviço citada no achado',
  EMAIL_DA_CONTA_ALVO: 'e-mail da única conta de serviço que precisa ser usada',
  EMAIL_DA_CONTA_NOVA: 'e-mail da conta de serviço criada no primeiro passo',
  NOME_DA_CONTA: 'nome da conta de serviço nova: de 6 a 30 letras minúsculas, números ou hífens',
  ID_DA_CHAVE: 'identificador da chave',
  FAIXA_DE_IP: 'faixa de endereços que deve continuar com acesso, como 203.0.113.0/24',
  PORTA_NECESSARIA: 'porta que deve continuar aberta, como 443',
  ORIGEM_ANTERIOR: 'origem anotada no primeiro passo',
  PORTAS_ANTERIORES: 'protocolos e portas anotados no primeiro passo, como tcp:22 ou all',
  REDES_ANTERIORES: 'redes autorizadas anotadas no primeiro passo, separadas por vírgula',
  NOME_NO_TERRAFORM: 'nome que o bloco tem no seu código Terraform',
} as const;

type Marker = keyof typeof MARKERS;

const MARKER_NAMES = Object.keys(MARKERS) as Marker[];

/** Endereços de onde o Identity-Aware Proxy abre as conexões de SSH e RDP, em IPv4. */
const IAP_RANGE = '35.235.240.0/20';

const LABEL = '[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?';
const PROJECT = '(?:[a-z0-9-]+(?:\\.[a-z0-9-]+)+:)?[a-z][a-z0-9-]{4,28}[a-z0-9]';
const DOMAIN = '[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+';
const EMAIL = `[A-Za-z0-9._%+'-]{1,64}@${DOMAIN}`;

/** Formatos que o Google aceita. O limite de tamanho vale antes da expressão, para texto enorme nem chegar nela. */
const FORMATS = {
  project: format(100, PROJECT),
  member: format(
    1000,
    'allUsers',
    'allAuthenticatedUsers',
    `(?:user|group|serviceAccount):${EMAIL}`,
    `domain:${DOMAIN}`,
    // Identidade de programa no Kubernetes (GKE).
    `serviceAccount:${PROJECT}\\.svc\\.id\\.goog\\[[a-z0-9.-]+/[a-z0-9.-]+\\]`,
    // Identidade federada, como a do GitHub Actions.
    `principal(?:Set)?://(?:iam|cloudresourcemanager)\\.googleapis\\.com/[A-Za-z0-9._~/:@%+=*-]+`,
  ),
  role: format(250, `(?:projects/${PROJECT}/|organizations/\\d+/)?roles/[A-Za-z0-9_.]+`),
  bucket: format(222, '(?=.{3})[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?)*'),
  computeName: format(63, LABEL),
  zone: format(63, '[a-z]+(?:-[a-z]+)+\\d+-[a-z][a-z0-9]*'),
  database: format(98, '[a-z][a-z0-9-]*'),
  serviceAccount: format(320, `[a-z0-9.-]+@${DOMAIN}`),
  keyId: format(64, '[0-9a-f]{8,}'),
} as const;

function isPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65_535;
}

function orMarker(value: string | undefined, accepts: Format, marker: Marker): string {
  return value !== undefined && accepts(value) ? value : marker;
}

function resolve(target: RemediationTarget) {
  const project = orMarker(target.project, FORMATS.project, 'ID_DO_PROJETO');
  const publicGrants = (target.publicGrants ?? []).filter(
    ({ member, role }) => ['allUsers', 'allAuthenticatedUsers'].includes(member) && FORMATS.role(role),
  );
  return {
    project,
    clearExemptions: target.clearExemptions === true,
    member: orMarker(target.member, FORMATS.member, 'MEMBRO_DO_IAM'),
    role: orMarker(target.role, FORMATS.role, 'PAPEL_ATUAL'),
    bucket: orMarker(target.bucket, FORMATS.bucket, 'NOME_DO_BUCKET'),
    publicGrants: publicGrants.length > 0 ? publicGrants : [{ member: 'MEMBRO_DO_IAM', role: 'PAPEL_ATUAL' }],
    instance: orMarker(target.instance, FORMATS.computeName, 'NOME_DA_MAQUINA'),
    zone: orMarker(target.zone, FORMATS.zone, 'ZONA_DA_MAQUINA'),
    firewallRule: orMarker(target.firewallRule, FORMATS.computeName, 'NOME_DA_REGRA'),
    database: orMarker(target.database, FORMATS.database, 'NOME_DO_BANCO'),
    serviceAccount: orMarker(target.serviceAccount, FORMATS.serviceAccount, 'EMAIL_DA_CONTA'),
    keyId: orMarker(target.keyId, FORMATS.keyId, 'ID_DA_CHAVE'),
    allowedRange: orMarker(target.allowedRange, isRestrictedRange, 'FAIXA_DE_IP'),
    port: target.port !== undefined && isPort(target.port) ? String(target.port) : 'PORTA_NECESSARIA',
    // Projeto antigo ligado a domínio (example.com:projeto) usa outro formato de e-mail.
    newAccount: project.includes(':') ? 'EMAIL_DA_CONTA_NOVA' : `NOME_DA_CONTA@${project}.iam.gserviceaccount.com`,
  };
}

type Values = ReturnType<typeof resolve>;

/** `name` é sempre texto deste arquivo. Argumentos e opções são citados aqui, sem exceção. */
function gcloud(name: string, args: readonly string[], flags: Readonly<Record<string, string | true>> = {}): string {
  const options = Object.entries(flags).map(([flag, value]) => (value === true ? `--${flag}` : `--${flag}=${quoteShell(value)}`));
  return [[`gcloud ${name}`, ...args.map(quoteShell)].join(' '), ...options].join(' \\\n  ');
}

type Fix = Omit<Remediation, 'ruleId' | 'placeholders'>;

const grantRole = ({ project }: Values, member: string, role: string): string =>
  gcloud('projects add-iam-policy-binding', [project], { member, role });

const revokeRole = ({ project, member, role }: Values): string =>
  gcloud('projects remove-iam-policy-binding', [project], { member, role });

const listMembers = ({ project, role }: Values): string =>
  gcloud('projects get-iam-policy', [project], {
    flatten: 'bindings[].members',
    filter: `bindings.role="${role}"`,
    format: 'value(bindings.members)',
  });

const REMOVE_NOTE =
  'Se o acesso foi dado por um bloco google_project_iam_member ou google_project_iam_binding, não cole este: ' +
  'tire o membro daquele bloco, porque os dois brigariam entre si. Ao colar mais de um conserto, mude o nome dos blocos.';

const removeBlock = ({ project, role, member }: Values, dependsOn = ''): string => hcl`resource "google_project_iam_member_remove" "acesso_indevido" {
  project = ${project}
  role    = ${role}
  member  = ${member}
`.concat(dependsOn, '}\n');

const restoreAccess = (v: Values): CommandStep => ({
  note: 'Devolve exatamente o acesso retirado, e com ele a falha.',
  command: grantRole(v, v.member, v.role),
});

/** O Google só aplica a mudança de firewall a conexões novas. */
const STILL_CONNECTED =
  'Quem já está conectado continua dentro depois deste conserto. Trate a máquina como invadida: guarde uma cópia do ' +
  'disco e troque as senhas e chaves que estavam nela.';

const COMPROMISED_MACHINE =
  'Desligar apaga a memória da máquina, que é prova. Copie o disco antes de qualquer mudança e não religue esta ' +
  'máquina: monte outra, limpa, no lugar.';

interface BroadRoleTexts {
  readonly risk: string;
  readonly ifCompromised: string;
  readonly caution?: string;
}

function replaceBroadRole(v: Values, { risk, ifCompromised, caution = '' }: BroadRoleTexts): Fix {
  return {
    gcloud: [
      { note: `Veja quem tem este papel hoje e guarde a resposta.${caution}`, command: listMembers(v) },
      {
        note: 'Dê primeiro o papel específico, para o trabalho não parar. Repita se precisar de mais de um.',
        command: grantRole(v, v.member, 'PAPEL_ESPECIFICO'),
      },
      { note: 'Confirme que o trabalho funciona e só então retire o papel amplo.', command: revokeRole(v) },
    ],
    terraform: {
      action: 'add',
      note: REMOVE_NOTE,
      code: `${hcl`resource "google_project_iam_member" "papel_especifico" {
  project = ${v.project}
  role    = "PAPEL_ESPECIFICO"
  member  = ${v.member}
}
`}\n${removeBlock(v, '\n  depends_on = [google_project_iam_member.papel_especifico]\n')}`,
    },
    risk,
    ifCompromised,
    undo: {
      note: 'Quem faz isto precisa ainda ter permissão para mudar o IAM. No Terraform, apagar o bloco não devolve o acesso.',
      steps: [restoreAccess(v)],
    },
    verify: { command: listMembers(v), expected: `A lista não mostra mais ${v.member}.` },
  };
}

const describeFirewall = ({ project, firewallRule }: Values): string =>
  gcloud('compute firewall-rules describe', [firewallRule], {
    project,
    format: 'yaml(allowed,sourceRanges,sourceTags,targetTags,logConfig)',
  });

const updateFirewall = ({ project, firewallRule }: Values, flags: Readonly<Record<string, string | true>>): string =>
  gcloud('compute firewall-rules update', [firewallRule], { project, ...flags });

const firewallBlock = ({ firewallRule }: Values, change: string): string => `${hcl`resource "google_compute_firewall" "NOME_NO_TERRAFORM" {
  name = ${firewallRule}
  # Mantenha o resto do bloco como está.
`}${change}}\n`;

const EDIT_NOTE = 'Não cole como bloco novo: leve só as linhas mostradas para o bloco que já existe no seu código.';

function restrictSource(v: Values, range: string, updateNote: string, risk: string): Fix {
  return {
    gcloud: [
      {
        note: 'Anote a origem e as portas de hoje. Se a regra também libera um site, separe em duas regras antes.',
        command: describeFirewall(v),
      },
      { note: updateNote, command: updateFirewall(v, { 'source-ranges': range }) },
    ],
    terraform: { action: 'edit', note: EDIT_NOTE, code: firewallBlock(v, hcl`  source_ranges = [${range}]\n`) },
    risk,
    ifCompromised: STILL_CONNECTED,
    undo: {
      note: 'Use a origem anotada no primeiro passo. Isso reabre a porta.',
      steps: [{ note: 'Volta a origem anterior.', command: updateFirewall(v, { 'source-ranges': 'ORIGEM_ANTERIOR' }) }],
    },
    verify: { command: describeFirewall(v), expected: `sourceRanges mostra só ${range}, sem 0.0.0.0/0 nem ::/0.` },
  };
}

const onInstance = ({ project, zone, instance }: Values, action: string, flags: Readonly<Record<string, string | true>> = {}): string =>
  gcloud(`compute instances ${action}`, [instance], { project, zone, ...flags });

const instanceBlock = ({ instance }: Values, change: string): string => `${hcl`resource "google_compute_instance" "NOME_NO_TERRAFORM" {
  name = ${instance}
  # Mantenha o resto do bloco como está.
`}${change}}\n`;

const STOP_FOR_UPDATE = '\n  # Autoriza o Terraform a desligar a máquina para fazer a mudança.\n  allow_stopping_for_update = true\n';

/** Mudança que o Google só aceita, ou só aplica, com a máquina desligada. */
const whileStopped = (v: Values, change: CommandStep): CommandStep[] => [
  { note: 'Anote se ela está ligada e, se estiver, desligue. O que roda nela sai do ar.', command: onInstance(v, 'stop') },
  change,
  {
    note:
      'Só se ela estava ligada antes: ligue de novo e confira se o programa voltou. Ligada, ela volta a ser cobrada e, ' +
      'se tiver IP público, volta para a internet.',
    command: onInstance(v, 'start'),
  },
];

const RESTART_COST =
  'Máquina ligada é cobrada. Se ela já estava desligada, não ligue no fim: isso começaria a gerar custo.';

const updateBucket = ({ bucket }: Values, flag: string): string =>
  gcloud('storage buckets update', [`gs://${bucket}`], { [flag]: true });

const describeBucket = ({ bucket }: Values, field: string): string =>
  gcloud('storage buckets describe', [`gs://${bucket}`], { format: `value(${field})` });

const bucketBlock = ({ bucket }: Values, change: string): string => `${hcl`resource "google_storage_bucket" "NOME_NO_TERRAFORM" {
  name = ${bucket}
  # Mantenha o resto do bloco como está.
`}${change}}\n`;

const PREVENTION = {
  terraform: '  public_access_prevention = "enforced"\n',
  risk:
    'Site, imagem ou arquivo que as pessoas abrem direto pelo endereço do bucket para de abrir. Links assinados ' +
    '(signed URLs) e contas com acesso próprio continuam funcionando.',
} as const;

const updateDatabase = ({ project, database }: Values, flags: Readonly<Record<string, string | true>>): string =>
  gcloud('sql instances patch', [database], { project, ...flags });

const describeDatabase = ({ project, database }: Values, format: string): string =>
  gcloud('sql instances describe', [database], { project, format });

const databaseBlock = ({ database }: Values, change: string): string => `${hcl`resource "google_sql_database_instance" "NOME_NO_TERRAFORM" {
  name = ${database}
  # Mantenha o resto do bloco como está.

  settings {
    # Mantenha as outras configurações.
`}${change}  }\n}\n`;

/** Junta ao que já existe: quem já registrava algo, ou tinha exceções, não perde nada. */
const ENABLE_AUDIT =
  '(.auditConfigs // []) as $configs' +
  ' | [$configs[] | select(.service == "allServices") | .auditLogConfigs[]?] as $current' +
  ' | .auditConfigs = [$configs[] | select(.service != "allServices")]' +
  ' + [{service: "allServices", auditLogConfigs: ($current + [{logType: "DATA_READ"}, {logType: "DATA_WRITE"}] | unique_by(.logType))}]';

/** Tira as isenções dos dois registros, em todos os serviços. */
const CLEAR_EXEMPTIONS =
  ' | .auditConfigs |= map(if .auditLogConfigs then .auditLogConfigs |=' +
  ' map(if .logType == "DATA_READ" or .logType == "DATA_WRITE" then del(.exemptedMembers) else . end) else . end)';

/** Sem o campo na política, o gcloud não mexe nos registros; para desligar é preciso mandar a lista vazia. */
const RESTORE_AUDIT = '.auditConfigs = ($before[0].auditConfigs // [])';

const readPolicy = ({ project }: Values, file: string): string =>
  `${gcloud('projects get-iam-policy', [project], { format: 'json' })} > ${file}`;

const writePolicy = ({ project }: Values, file: string): string => gcloud('projects set-iam-policy', [project, file]);

/** Os únicos papéis da SEN-IAM-005 que o Google aceita numa conta de serviço só. Os outros valem do projeto para cima. */
const SERVICE_ACCOUNT_ROLES: ReadonlySet<string> = new Set([
  'roles/iam.serviceAccountAdmin',
  'roles/iam.serviceAccountKeyAdmin',
  'roles/iam.serviceAccountTokenCreator',
  'roles/iam.serviceAccountUser',
  'roles/iam.workloadIdentityUser',
]);

const CHECK_KEYS = 'Quem o teve pode ter criado chaves ou credenciais de outras contas: confira as chaves de todas elas.';

function moveToAccount(v: Values): Fix {
  return {
    gcloud: [
      {
        note: 'Dê o mesmo papel só na conta de serviço que precisa ser usada.',
        command: gcloud('iam service-accounts add-iam-policy-binding', ['EMAIL_DA_CONTA_ALVO'], {
          project: v.project,
          member: v.member,
          role: v.role,
        }),
      },
      { note: 'Confirme que o trabalho funciona e só então retire o papel do projeto inteiro.', command: revokeRole(v) },
    ],
    terraform: {
      action: 'add',
      note: REMOVE_NOTE,
      code: `${hcl`resource "google_service_account_iam_member" "so_nesta_conta" {
  service_account_id = ${`projects/${v.project}/serviceAccounts/EMAIL_DA_CONTA_ALVO`}
  role               = ${v.role}
  member             = ${v.member}
}
`}\n${removeBlock(v, '\n  depends_on = [google_service_account_iam_member.so_nesta_conta]\n')}`,
    },
    risk:
      'Publicações e automações que usam outra conta de serviço falham com "permissão negada". Repita o primeiro passo ' +
      'para cada conta que for mesmo necessária.',
    ifCompromised:
      'Não reconhece quem tem este papel? Pule o passo que dá o papel na conta de serviço e retire o papel do projeto agora. ' +
      CHECK_KEYS,
    undo: {
      note: 'No Terraform, apagar o bloco não devolve o acesso ao projeto.',
      steps: [restoreAccess(v)],
    },
    verify: { command: listMembers(v), expected: `A lista não mostra mais ${v.member}.` },
  };
}

/** Uma entrada por regra: criar regra no catálogo sem escrever o conserto dela não compila. */
const FIXES: Readonly<Record<RuleId, (values: Values) => Fix>> = {
  'SEN-IAM-001': (v) => ({
    gcloud: [
      { note: 'Veja quem tem este papel hoje e guarde a resposta.', command: listMembers(v) },
      { note: 'Retire o acesso público.', command: revokeRole(v) },
    ],
    terraform: { action: 'add', note: REMOVE_NOTE, code: removeBlock(v) },
    risk: 'Quem usa o projeto sem se identificar, ou com uma conta Google que não recebeu acesso próprio, perde o acesso na hora.',
    undo: {
      note: 'Prefira dar acesso só a quem reclamou. O comando abaixo reabre para o público. No Terraform, apagar o bloco não devolve o acesso.',
      steps: [restoreAccess(v)],
    },
    verify: { command: listMembers(v), expected: 'A lista não mostra allUsers nem allAuthenticatedUsers.' },
  }),

  'SEN-IAM-002': (v) =>
    replaceBroadRole(v, {
      risk:
        'A pessoa ou o grupo perde tudo o que o papel específico não cobre. Se for o único Owner, não rode: ninguém mais ' +
        'conseguiria administrar o projeto. Confira antes, na lista do primeiro passo, se outra pessoa tem Owner.',
      ifCompromised:
        'Não reconhece esta pessoa ou este grupo? Confira se alguém de confiança tem Owner. Pule o passo que dá o papel ' +
        'específico e retire o papel amplo agora.',
      caution: ' Se for o papel de Owner e só aparecer uma pessoa, pare aqui: ela precisa continuar.',
    }),

  'SEN-IAM-003': (v) =>
    replaceBroadRole(v, {
      risk:
        'Todo programa que usa esta conta pode falhar com "permissão negada" se faltar algum papel. Teste fora do horário ' +
        'de uso. Na conta padrão, isso vale para todas as máquinas e funções que não têm conta própria.',
      ifCompromised:
        'Não reconhece esta conta de serviço? Pule o passo que dá o papel específico e retire o papel amplo agora. Se a ' +
        'conta é sua e pode estar em uso por outra pessoa, desative-a também.',
    }),

  'SEN-IAM-004': (v) => {
    const flags = { 'iam-account': v.serviceAccount, project: v.project };
    const list = gcloud('iam service-accounts keys list', [], {
      ...flags,
      'managed-by': 'user',
      format: 'table(name.basename(),validAfterTime,disabled)',
    });
    return {
      gcloud: [
        {
          note: 'Desative a chave, sem apagar. Dá para voltar atrás.',
          command: gcloud('iam service-accounts keys disable', [v.keyId], flags),
        },
        {
          note: 'Só depois de alguns dias sem nada quebrar, apague. Este passo não tem volta.',
          command: gcloud('iam service-accounts keys delete', [v.keyId], flags),
        },
      ],
      terraform: {
        action: 'delete',
        note: 'O Terraform não desativa chave, só apaga, e apagar não tem volta. Desative antes pelo gcloud e espere alguns dias.',
        code: `# Procure o bloco da chave desta conta e apague:
${hcl`# resource "google_service_account_key" "NOME_NO_TERRAFORM" {
#   service_account_id = ${v.serviceAccount}
# }
`}`,
      },
      risk:
        'O programa, o servidor ou a automação que ainda usa esta chave para de se autenticar. Um acesso temporário já ' +
        'emitido por ela continua valendo até vencer: se a chave vazou, desativar a chave não basta.',
      ifCompromised:
        'Desative também a conta de serviço: isso para tudo o que a usa, inclusive o acesso temporário já emitido. Não ' +
        'apague nada enquanto investiga.',
      undo: {
        note: 'Vale só enquanto a chave não foi apagada. Depois disso, é preciso criar outra.',
        steps: [{ note: 'Ativa a chave de novo.', command: gcloud('iam service-accounts keys enable', [v.keyId], flags) }],
      },
      verify: { command: list, expected: `A chave ${v.keyId} aparece com DISABLED igual a True, ou não aparece mais.` },
    };
  },

  'SEN-IAM-005': (v) =>
    v.role === 'PAPEL_ATUAL' || SERVICE_ACCOUNT_ROLES.has(v.role)
      ? moveToAccount(v)
      : replaceBroadRole(v, {
          risk:
            'Quem tem este papel perde tudo o que o papel específico não cobre. Se também precisa agir por uma conta de ' +
            'serviço, dê a permissão só nela.',
          ifCompromised:
            'Não reconhece quem tem este papel? Pule o passo que dá o papel específico e retire o papel amplo agora. ' +
            CHECK_KEYS,
        }),

  'SEN-NET-001': (v) => ({
    gcloud: [
      { note: 'Anote a origem e as portas de hoje. Você precisa disso para desfazer.', command: describeFirewall(v) },
      {
        note: 'Deixe só a porta usada e só a origem conhecida. A lista nova substitui a antiga inteira.',
        command: updateFirewall(v, { allow: `tcp:${v.port}`, 'source-ranges': v.allowedRange }),
      },
    ],
    terraform: {
      action: 'edit',
      note: EDIT_NOTE,
      code: firewallBlock(v, hcl`  source_ranges = [${v.allowedRange}]

  # Fica só este bloco allow. Apague os outros.
  allow {
    protocol = "tcp"
    ports    = [${v.port}]
  }
`),
    },
    risk:
      'Tudo o que entrava por esta regra e não estiver na porta e na origem escolhidas para: site, SSH, ping, conversa ' +
      'entre máquinas. Conexões já abertas continuam; só as novas são barradas.',
    ifCompromised: STILL_CONNECTED,
    undo: {
      note: 'Use o que anotou no primeiro passo. Isso reabre tudo para a internet.',
      steps: [
        {
          note: 'Volta as portas e a origem anteriores.',
          command: updateFirewall(v, { allow: 'PORTAS_ANTERIORES', 'source-ranges': 'ORIGEM_ANTERIOR' }),
        },
      ],
    },
    verify: {
      command: describeFirewall(v),
      expected: `allowed mostra só tcp ${v.port}, e sourceRanges mostra só ${v.allowedRange}.`,
    },
  }),

  'SEN-NET-002': (v) =>
    restrictSource(
      v,
      IAP_RANGE,
      'Deixe a porta aberta só para o Identity-Aware Proxy, a portaria do Google.',
      'SSH ou RDP direto pelo IP deixa de conectar. Passe a entrar com gcloud compute ssh --tunnel-through-iap, que exige ' +
        'o papel roles/iap.tunnelResourceAccessor. As outras portas da mesma regra também fecham para a internet. ' +
        'Conexões já abertas continuam.',
    ),

  'SEN-NET-003': (v) => ({
    gcloud: [
      {
        note: 'Anote o IP e o nome do acesso, em accessConfigs. Se o nome não for external-nat, troque no próximo passo.',
        command: onInstance(v, 'describe', { format: 'yaml(networkInterfaces)' }),
      },
      {
        note: 'Retire o IP público IPv4 da primeira placa de rede.',
        command: onInstance(v, 'delete-access-config', { 'network-interface': 'nic0', 'access-config-name': 'external-nat' }),
      },
      {
        note: 'Só se a máquina também tiver IP público IPv6: volte a placa para IPv4. Ela perde também o IPv6 interno.',
        command: onInstance(v, 'network-interfaces update', { 'network-interface': 'nic0', 'stack-type': 'IPV4_ONLY' }),
      },
    ],
    terraform: {
      action: 'edit',
      note: EDIT_NOTE,
      code: instanceBlock(v, `
  network_interface {
    # Mantenha network e subnetwork.
    # Apague os blocos access_config e ipv6_access_config: são eles que dão o IP público.
  }
`),
    },
    risk:
      'Quem acessa a máquina pelo IP público perde o acesso, e ela perde a saída para a internet, como atualizações. O IP ' +
      'pode não voltar: se for temporário, o Google sorteia outro.',
    cost:
      'Se o IP for fixo (reservado), ele continua cobrado depois de solto, e mais caro do que em uso: libere-o com gcloud ' +
      'compute addresses delete quando não precisar mais. Cloud NAT e balanceador de carga, que costumam ficar no lugar, ' +
      'também são pagos.',
    undo: {
      note: 'A máquina recebe um IP novo, que é cobrado, e volta para a internet. Atualize o DNS e o que apontava para o antigo.',
      steps: [
        {
          note: 'Cria outro IP público.',
          command: onInstance(v, 'add-access-config', { 'network-interface': 'nic0', 'access-config-name': 'external-nat' }),
        },
      ],
    },
    verify: {
      command: onInstance(v, 'describe', { format: 'yaml(networkInterfaces)' }),
      expected: 'Nenhuma placa mostra accessConfigs nem ipv6AccessConfigs.',
    },
  }),

  'SEN-NET-004': (v) =>
    restrictSource(
      v,
      v.allowedRange,
      'Deixe a porta do banco aberta só para a rede da aplicação.',
      'Programa, relatório ou pessoa que conecta ao banco de fora da faixa escolhida para de conectar. As outras portas da ' +
        'mesma regra ficam restritas à mesma faixa. Conexões já abertas continuam.',
    ),

  'SEN-NET-005': (v) => ({
    gcloud: [
      {
        note: 'Ligue o registro, sem os detalhes extras (como o país e o nome da máquina), para gerar menos volume.',
        command: updateFirewall(v, { 'enable-logging': true, 'logging-metadata': 'exclude-all' }),
      },
    ],
    terraform: {
      action: 'edit',
      note: EDIT_NOTE,
      code: firewallBlock(v, `
  log_config {
    metadata = "EXCLUDE_ALL_METADATA"
  }
`),
    },
    risk: 'Nada para de funcionar: a regra libera e bloqueia o mesmo de antes. Só conexões TCP e UDP novas são registradas.',
    cost:
      'É cobrado por volume e fica fora da franquia gratuita do Cloud Logging (tabela de preços do Google consultada em ' +
      '22/12/2026). Uma regra aberta para a internet recebe muita tentativa. Feche a regra antes, se puder.',
    undo: {
      note: 'O que já foi gravado continua guardado até o prazo do Cloud Logging.',
      steps: [{ note: 'Desliga o registro.', command: updateFirewall(v, { 'no-enable-logging': true }) }],
    },
    verify: { command: describeFirewall(v), expected: 'logConfig mostra enable: true.' },
  }),

  'SEN-VM-001': (v) => ({
    gcloud: [
      {
        note:
          'Veja se alguma regra de firewall, principalmente de bloqueio, mira a conta antiga. Se houver, acrescente a conta nova ' +
          'a ela antes da troca: sem isso, a máquina sai do bloqueio. A simulação não conta esse efeito.',
        command: gcloud('compute firewall-rules list', [], {
          project: v.project,
          filter: `targetServiceAccounts:${v.serviceAccount}`,
          format: 'table(name,direction,priority,targetServiceAccounts.list())',
        }),
      },
      {
        note: 'Crie uma conta de serviço só para esta máquina.',
        command: gcloud('iam service-accounts create', ['NOME_DA_CONTA'], { project: v.project }),
      },
      {
        note: 'Dê a ela só o papel que o programa usa. Repita se precisar de mais de um.',
        command: grantRole(v, `serviceAccount:${v.newAccount}`, 'PAPEL_ESPECIFICO'),
      },
      ...whileStopped(v, {
        note: 'Troque a identidade. O escopo é amplo de propósito: quem limita agora são os papéis da conta.',
        command: onInstance(v, 'set-service-account', { 'service-account': v.newAccount, scopes: 'cloud-platform' }),
      }),
    ],
    terraform: {
      action: 'edit',
      note:
        'Antes, acrescente a conta nova às regras de firewall que citam a antiga em target_service_accounts. Os dois ' +
        'primeiros blocos são novos. No da máquina, troque só service_account e mantenha o resto.',
      code: `${hcl`resource "google_service_account" "so_desta_maquina" {
  project    = ${v.project}
  account_id = "NOME_DA_CONTA"
}

resource "google_project_iam_member" "so_desta_maquina" {
  project = ${v.project}
  role    = "PAPEL_ESPECIFICO"
  member  = google_service_account.so_desta_maquina.member
}
`}\n${instanceBlock(v, `
  service_account {
    email  = google_service_account.so_desta_maquina.email
    scopes = ["cloud-platform"]
  }
${STOP_FOR_UPDATE}`)}`,
    },
    risk:
      'A máquina sai do ar durante a troca, e um IP público temporário pode mudar. Depois, o programa falha com "permissão ' +
      'negada" se faltar algum papel na conta nova. Se ela tiver SSD local, leia o aviso do gcloud antes de desligar.',
    ifCompromised: COMPROMISED_MACHINE,
    cost: RESTART_COST,
    undo: {
      note: 'A máquina volta a usar a conta padrão. Também exige desligar.',
      steps: whileStopped(v, {
        note: 'Devolva a conta anterior.',
        command: onInstance(v, 'set-service-account', { 'service-account': v.serviceAccount, scopes: 'cloud-platform' }),
      }),
    },
    verify: {
      command: onInstance(v, 'describe', { format: 'yaml(status,serviceAccounts)' }),
      expected: 'status mostra RUNNING, e email mostra a conta nova, sem -compute@developer.',
    },
  }),

  'SEN-VM-002': (v) => ({
    gcloud: [
      {
        note: 'Desligue a porta nesta máquina. Vale mesmo que ela esteja ligada para o projeto inteiro.',
        command: onInstance(v, 'add-metadata', { metadata: 'serial-port-enable=FALSE' }),
      },
    ],
    terraform: {
      action: 'edit',
      note: `${EDIT_NOTE} Se já houver metadata, acrescente só a linha: apagar as outras pode tirar chaves SSH.`,
      code: instanceBlock(v, `
  metadata = {
    serial-port-enable = "FALSE"
  }
`),
    },
    risk:
      'Quem entra na máquina pela porta serial perde esse caminho, útil quando o SSH quebra. O resto da máquina não ' +
      'muda, e não é preciso desligar.',
    undo: {
      note: 'Ligue só durante o conserto e desligue em seguida.',
      steps: [{ note: 'Liga a porta serial.', command: onInstance(v, 'add-metadata', { metadata: 'serial-port-enable=TRUE' }) }],
    },
    verify: {
      command: onInstance(v, 'describe', { format: 'yaml(metadata.items,resourceStatus.effectiveInstanceMetadata)' }),
      expected: 'serial-port-enable mostra FALSE.',
    },
  }),

  'SEN-VM-003': (v) => ({
    gcloud: whileStopped(v, {
      note: 'Ative a inicialização segura.',
      command: onInstance(v, 'update', { 'shielded-secure-boot': true }),
    }),
    terraform: {
      action: 'edit',
      note: EDIT_NOTE,
      code: instanceBlock(v, `
  shielded_instance_config {
    enable_secure_boot = true
  }
${STOP_FOR_UPDATE}`),
    },
    risk:
      'A máquina sai do ar durante a mudança, e um IP público temporário pode mudar. Se usa driver sem assinatura, como ' +
      'alguns de placa de vídeo, o driver não carrega ou ela não liga. Teste antes numa cópia. Só funciona se a imagem aceitar Shielded VM.',
    ifCompromised: COMPROMISED_MACHINE,
    cost: RESTART_COST,
    undo: {
      note: 'Use se a máquina não ligar ou se um driver parar.',
      steps: whileStopped(v, {
        note: 'Desative a inicialização segura.',
        command: onInstance(v, 'update', { 'no-shielded-secure-boot': true }),
      }),
    },
    verify: {
      command: onInstance(v, 'describe', { format: 'yaml(status,shieldedInstanceConfig)' }),
      expected: 'status mostra RUNNING, e enableSecureBoot mostra true.',
    },
  }),

  'SEN-STO-001': (v) => {
    const onGrants = (action: string): string =>
      v.publicGrants
        .map(({ member, role }) => gcloud(`storage buckets ${action}`, [`gs://${v.bucket}`], { member, role }))
        .join('\n');
    return {
      gcloud: [
        { note: 'Feche o acesso público de uma vez. É fácil de desfazer.', command: updateBucket(v, 'public-access-prevention') },
        {
          note: 'Quando tiver certeza, retire também a permissão pública, que ficou guardada sem efeito.',
          command: onGrants('remove-iam-policy-binding'),
        },
      ],
      terraform: {
        action: 'edit',
        note: `${EDIT_NOTE} Apague também os blocos google_storage_bucket_iam que citam allUsers ou allAuthenticatedUsers.`,
        code: bucketBlock(v, PREVENTION.terraform),
      },
      risk: `${PREVENTION.risk} Se o bucket hospeda um site, publique de outro jeito antes. Pode levar até 10 minutos para valer.`,
      ifCompromised:
        'O fechamento pode levar até 10 minutos, e cópias guardadas em cache na internet podem seguir abertas por mais um ' +
        'tempo. Considere que o que estava público já foi copiado, e troque senhas e chaves que estavam nos arquivos.',
      undo: {
        note: 'Isso reabre o bucket para qualquer pessoa. Confirme antes que não há dado pessoal nele.',
        steps: [
          { note: 'Deixa de impor a prevenção.', command: updateBucket(v, 'no-public-access-prevention') },
          { note: 'Só se você já tinha retirado a permissão pública.', command: onGrants('add-iam-policy-binding') },
        ],
      },
      verify: { command: describeBucket(v, 'public_access_prevention'), expected: 'A resposta é enforced.' },
    };
  },

  'SEN-STO-002': (v) => ({
    gcloud: [
      { note: 'Impeça que alguém abra este bucket ao público, mesmo por engano.', command: updateBucket(v, 'public-access-prevention') },
    ],
    terraform: { action: 'edit', note: EDIT_NOTE, code: bucketBlock(v, PREVENTION.terraform) },
    risk: PREVENTION.risk,
    undo: {
      note: 'O bucket volta a seguir a política da organização, se houver uma.',
      steps: [{ note: 'Deixa de impor a prevenção.', command: updateBucket(v, 'no-public-access-prevention') }],
    },
    verify: { command: describeBucket(v, 'public_access_prevention'), expected: 'A resposta é enforced.' },
  }),

  'SEN-STO-003': (v) => ({
    gcloud: [
      {
        note: 'Veja quem tem acesso pelo bucket. Quem só tinha acesso arquivo por arquivo não aparece e vai perder.',
        command: gcloud('storage buckets get-iam-policy', [`gs://${v.bucket}`]),
      },
      { note: 'Ative o acesso uniforme.', command: updateBucket(v, 'uniform-bucket-level-access') },
    ],
    terraform: { action: 'edit', note: EDIT_NOTE, code: bucketBlock(v, '  uniform_bucket_level_access = true\n') },
    risk:
      'Quem só tinha permissão em arquivos específicos perde o acesso, e o programa que grava ou lê permissões por arquivo ' +
      '(ACL) recebe erro. Dê antes o acesso equivalente no bucket.',
    undo: {
      note:
        'Só é possível antes de completar 90 dias seguidos. Depois disso, a mudança é permanente. As permissões antigas ' +
        'por arquivo voltam.',
      steps: [{ note: 'Volta a aceitar permissão por arquivo.', command: updateBucket(v, 'no-uniform-bucket-level-access') }],
    },
    verify: { command: describeBucket(v, 'uniform_bucket_level_access'), expected: 'A resposta é True.' },
  }),

  'SEN-SQL-001': (v) => ({
    gcloud: [
      {
        note: 'Anote as redes autorizadas de hoje. Você precisa disso para desfazer.',
        command: describeDatabase(v, 'yaml(settings.ipConfiguration)'),
      },
      {
        note: 'Autorize só a rede conhecida. A lista nova substitui a antiga inteira.',
        command: updateDatabase(v, { 'authorized-networks': v.allowedRange }),
      },
      {
        note: 'Melhor ainda, se todos já usam IP privado ou o Cloud SQL Auth Proxy: não autorize rede nenhuma.',
        command: updateDatabase(v, { 'clear-authorized-networks': true }),
      },
    ],
    terraform: {
      action: 'edit',
      note: `${EDIT_NOTE} Apague os outros blocos authorized_networks, principalmente o de 0.0.0.0/0.`,
      code: databaseBlock(v, hcl`
    ip_configuration {
      # Sem nenhum bloco authorized_networks, só entra quem usa IP privado ou o Auth Proxy.
      authorized_networks {
        name  = "acesso-conhecido"
        value = ${v.allowedRange}
      }
    }
`),
    },
    risk:
      'Aplicação, painel ou pessoa que conecta pelo IP público de fora da faixa escolhida para de conectar. Quem usa o ' +
      'Cloud SQL Auth Proxy ou IP privado não é afetado. Conexões já abertas continuam.',
    ifCompromised:
      'Quem já está conectado continua no banco até ele reiniciar. Troque as senhas do banco e só então reinicie, sabendo ' +
      'que ele sai do ar por alguns instantes.',
    undo: {
      note: 'Devolva só as redes conhecidas. Colocar 0.0.0.0/0 de volta reabre o banco para a internet.',
      steps: [{ note: 'Volta a lista anterior.', command: updateDatabase(v, { 'authorized-networks': 'REDES_ANTERIORES' }) }],
    },
    verify: {
      command: describeDatabase(v, 'yaml(settings.ipConfiguration.authorizedNetworks)'),
      expected: '0.0.0.0/0 não aparece.',
    },
  }),

  'SEN-SQL-002': (v) => ({
    gcloud: [
      {
        note: 'Confirme antes que as aplicações já conectam com TLS. Depois, recuse conexão sem criptografia.',
        command: updateDatabase(v, { 'ssl-mode': 'ENCRYPTED_ONLY' }),
      },
    ],
    terraform: {
      action: 'edit',
      note: EDIT_NOTE,
      code: databaseBlock(v, `
    ip_configuration {
      # Mantenha as outras linhas deste bloco.
      ssl_mode = "ENCRYPTED_ONLY"
    }
`),
    },
    risk:
      'Aplicação que conecta sem TLS passa a receber erro. No SQL Server, o banco reinicia e sai do ar por alguns ' +
      'instantes. No PostgreSQL, conexões antigas sem TLS seguem abertas até você reiniciar o banco.',
    undo: {
      note: 'Volta a aceitar conexão sem criptografia. No SQL Server, reinicia de novo.',
      steps: [
        { note: 'Aceita os dois tipos de conexão.', command: updateDatabase(v, { 'ssl-mode': 'ALLOW_UNENCRYPTED_AND_ENCRYPTED' }) },
      ],
    },
    verify: {
      command: describeDatabase(v, 'value(settings.ipConfiguration.sslMode)'),
      expected: 'A resposta é ENCRYPTED_ONLY.',
    },
  }),

  'SEN-SQL-003': (v) => ({
    gcloud: [
      {
        note: 'Ative o backup diário. O horário é UTC: 05:00 são 2h da manhã em Brasília.',
        command: updateDatabase(v, { 'backup-start-time': '05:00' }),
      },
    ],
    terraform: {
      action: 'edit',
      note: EDIT_NOTE,
      code: databaseBlock(v, `
    backup_configuration {
      enabled    = true
      start_time = "05:00" # UTC
    }
`),
    },
    risk:
      'Não muda o acesso ao banco. Escolha um horário de pouco uso. Se o gcloud avisar que vai reiniciar o banco, pare e ' +
      'deixe para uma hora em que ele possa sair do ar.',
    cost: 'O espaço ocupado pelos backups é cobrado por GB, conforme o tamanho do banco. Veja o preço da sua região antes.',
    undo: {
      note: 'Sem backup, um erro ou um ataque que apague os dados pode ser definitivo.',
      steps: [{ note: 'Desliga o backup automático.', command: updateDatabase(v, { 'no-backup': true }) }],
    },
    verify: {
      command: describeDatabase(v, 'yaml(settings.backupConfiguration)'),
      expected: 'enabled mostra true. No dia seguinte, confira se o primeiro backup apareceu.',
    },
  }),

  'SEN-LOG-001': (v) => ({
    gcloud: [
      { note: 'Guarde uma cópia da política de acesso do projeto.', command: readPolicy(v, 'politica-antes.json') },
      {
        note: `Prepare a versão com os registros ligados${v.clearExemptions ? ' e sem contas isentas' : ''}, usando o programa jq. Nada muda na nuvem ainda.`,
        command: `jq ${quoteShell(v.clearExemptions ? ENABLE_AUDIT + CLEAR_EXEMPTIONS : ENABLE_AUDIT)} politica-antes.json > politica-nova.json`,
      },
      {
        note: 'Confira a diferença. Só a parte auditConfigs pode mudar: se bindings ou etag mudou, pare.',
        command: 'diff <(jq -S . politica-antes.json) <(jq -S . politica-nova.json)',
      },
      { note: 'Aplique. Este comando grava a política inteira do projeto.', command: writePolicy(v, 'politica-nova.json') },
    ],
    terraform: {
      action: 'add',
      note:
        'Se já houver um google_project_iam_audit_config para allServices, acrescente os dois tipos a ele em vez de colar.' +
        (v.clearExemptions ? ' Apague as linhas exempted_members, em todos os serviços.' : ''),
      code: hcl`resource "google_project_iam_audit_config" "acesso_a_dados" {
  project = ${v.project}
  service = "allServices"

  audit_log_config {
    log_type = "DATA_READ"
  }

  audit_log_config {
    log_type = "DATA_WRITE"
  }
}
`,
    },
    risk:
      'Os programas não mudam. O perigo está no gcloud: ele grava a política inteira, e um arquivo errado pode tirar o ' +
      'acesso de todos ao projeto. Não edite bindings nem etag. Se o gcloud recusar por mudança no meio, recomece do primeiro passo.',
    cost:
      'O Cloud Logging cobra por volume acima de 50 GiB por projeto por mês (tabela de preços do Google consultada em ' +
      '22/12/2026). Com todos os serviços ligados, o volume pode crescer rápido: acompanhe nos primeiros dias.',
    undo: {
      note: 'Volta só os registros ao que eram, sem mexer nos acessos dados depois. O que já foi gravado continua guardado.',
      steps: [
        { note: 'Leia a política de agora.', command: readPolicy(v, 'politica-atual.json') },
        {
          note: 'Coloque nela a configuração de registros da cópia antiga.',
          command: `jq --slurpfile before politica-antes.json ${quoteShell(RESTORE_AUDIT)} politica-atual.json > politica-volta.json`,
        },
        { note: 'Aplique.', command: writePolicy(v, 'politica-volta.json') },
      ],
    },
    verify: {
      command: gcloud('projects get-iam-policy', [v.project], { format: 'yaml(auditConfigs)' }),
      expected: 'allServices aparece com DATA_READ e DATA_WRITE.',
    },
  }),
};

export function remediationFor(ruleId: RuleId, target: RemediationTarget = {}): Remediation {
  const fix = FIXES[ruleId](resolve(target));
  return { ruleId, ...fix, placeholders: placeholdersIn(fix) };
}

function placeholdersIn({ gcloud: steps, terraform, undo, verify }: Fix): Remediation['placeholders'] {
  const text = [...steps, ...undo.steps, verify].map(({ command }) => command).concat(terraform.code).join('\n');
  const words = new Set(text.match(/\w+/g));
  return MARKER_NAMES.filter((marker) => words.has(marker)).map((marker) => ({ marker, meaning: MARKERS[marker] }));
}

/**
 * `extra` completa o que o achado não traz, como a faixa de IP que a pessoa digitou.
 * Indefinido quando a regra é desconhecida (arquivo de outra versão) ou o recurso não é do Google Cloud.
 */
export function remediationForFinding(finding: Finding, extra: RemediationTarget = {}): Remediation | undefined {
  const { ruleId, resource } = finding;
  if (!isRuleId(ruleId) || resource.provider !== 'gcp') return undefined;
  return remediationFor(ruleId, { ...targetOf(finding), ...extra });
}

function isRuleId(id: string): id is RuleId {
  return Object.hasOwn(FIXES, id);
}

/** O achado não guarda membro, papel nem conta em campos próprios: eles saem do texto escrito em rules.ts. */
function targetOf({ ruleId, resource: { kind, id, name, location }, detail }: Finding): RemediationTarget {
  const project = /\/projects\/([^/]+)/.exec(id)?.[1];
  switch (kind) {
    case 'project': {
      if (ruleId === 'SEN-LOG-001') return { project, clearExemptions: detail.includes('Contas isentas:') };
      const [, member, role] = /^(\S+) tem o papel ([^\s,:]+)/.exec(detail) ?? [];
      return { project, member, role };
    }
    case 'instance':
      return {
        project,
        instance: name,
        zone: /\/zones\/([^/]+)/.exec(id)?.[1] ?? location,
        serviceAccount: /herda tudo o que (\S+) pode fazer/.exec(detail)?.[1],
      };
    case 'firewall':
      return { project, firewallRule: name };
    case 'bucket':
      return {
        bucket: name,
        // A segunda forma é a dos arquivos gerados antes da versão 2.
        publicGrants: [...detail.matchAll(/(allUsers|allAuthenticatedUsers)(?:, com o papel | \()([^\s()]+)\)/g)].map(
          ([, member = '', role = '']) => ({ member, role }),
        ),
      };
    case 'database':
      return { project, database: name };
    case 'service-account-key':
      return {
        project,
        serviceAccount: /^(?:Chave de|A chave é um arquivo que vale como senha de) (\S+?)(?:\. Foi)? criada /.exec(detail)?.[1],
        keyId: /\/keys\/([^/]+)$/.exec(id)?.[1],
      };
  }
}
