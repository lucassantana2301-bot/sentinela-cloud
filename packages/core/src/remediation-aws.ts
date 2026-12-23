import { readAwsText } from './aws-text.js';
import type { AwsRuleId } from './catalog-aws.js';
import type { Finding } from './finding.js';
import type { TrailGap } from './model.js';
import type { CommandStep, Remediation } from './remediation.js';
import { format, hcl, isRestrictedRange, quoteShell } from './snippets.js';

/**
 * Conserto da AWS, com as mesmas garantias do Google Cloud: só entra no texto o que tem o formato que a AWS aceita,
 * sempre citado. O que não passa vira um marcador em maiúsculas.
 */
export interface AwsRemediation extends Omit<Remediation, 'ruleId' | 'gcloud' | 'placeholders'> {
  readonly ruleId: AwsRuleId;
  /** Em ordem, para a AWS CLI versão 2. */
  readonly aws: readonly CommandStep[];
  readonly placeholders: readonly { readonly marker: Marker; readonly meaning: string }[];
}

export type AnyRemediation = Remediation | AwsRemediation;

export function commandSteps(fix: AnyRemediation): readonly CommandStep[] {
  return 'aws' in fix ? fix.aws : fix.gcloud;
}

export const AWS_REMEDIATION_NOTICE =
  'O suporte à AWS é experimental: estes comandos ainda não foram executados numa conta real. O Sentinela só mostra o ' +
  'texto; quem executa é você. Rode no CloudShell da AWS, um passo por vez, e troque o que estiver em ' +
  'MAIÚSCULAS_COM_TRAÇO. Se o recurso foi criado pelo Terraform, corrija no Terraform: um conserto feito só pela linha de ' +
  'comando é desfeito na próxima aplicação. Se alguém já entrou, feche primeiro pela linha de comando e não use os passos ' +
  'de desfazer. Depois, faça uma nova varredura para confirmar.';

export interface AwsTarget {
  readonly region?: string;
  /** "user", "group" ou "role". */
  readonly ownerType?: string;
  readonly ownerName?: string;
  /** ARN da política pronta ou `embutida NOME`. */
  readonly policyArn?: string;
  readonly inlinePolicy?: string;
  readonly instanceId?: string;
  readonly groupId?: string;
  readonly ruleId?: string;
  readonly bucket?: string;
  readonly database?: string;
  readonly accessKeyId?: string;
  /** Faixa IPv4 que deve continuar com acesso, ex.: 203.0.113.0/24. */
  readonly allowedRange?: string;
  /** Porta TCP que deve continuar aberta. */
  readonly port?: number;
  /** A regra aberta é de IPv6. */
  readonly isIpv6?: boolean;
  /** A trilha que já existe, quando é ela que se conserta. */
  readonly trailName?: string;
  readonly trailGaps?: readonly TrailGap[];
}

const MARKERS = {
  REGIAO: 'região do recurso, como sa-east-1',
  NOME_DO_USUARIO: 'nome do usuário do IAM',
  NOME_DO_GRUPO: 'nome do grupo do IAM',
  NOME_DO_PAPEL: 'nome do papel (role)',
  ARN_DA_POLITICA_ATUAL: 'ARN da política que será retirada, como arn:aws:iam::aws:policy/AdministratorAccess',
  NOME_DA_POLITICA: 'nome da política embutida que será retirada',
  ARN_DA_POLITICA_ESPECIFICA: 'ARN de uma política só com o que a pessoa ou o programa usa',
  ARN_DE_QUEM_PRECISA: 'ARN da conta ou do papel que precisa mesmo assumir este, como arn:aws:iam::123456789012:root',
  ID_DA_MAQUINA: 'ID da máquina, como i-0123456789abcdef0',
  ID_DA_PLACA: 'ID da placa de rede anotado no primeiro passo, como eni-0123456789abcdef0',
  ID_DA_ASSOCIACAO: 'ID da associação do Elastic IP anotado no primeiro passo, como eipassoc-0123456789abcdef0',
  ENDERECO_IPV6: 'endereço IPv6 anotado no primeiro passo',
  ID_DO_GRUPO: 'ID do grupo de segurança, como sg-0123456789abcdef0',
  ID_DA_REGRA: 'ID da regra do grupo de segurança, como sgr-0123456789abcdef0',
  NOME_DO_BUCKET: 'nome do bucket, sem s3://',
  NOME_DO_BANCO: 'identificador do banco no RDS',
  ID_DA_CHAVE: 'ID da chave de acesso, que começa com AKIA',
  FAIXA_DE_IP: 'faixa de endereços que deve continuar com acesso, como 203.0.113.0/24',
  FAIXA_DE_IPV6: 'faixa IPv6 que deve continuar com acesso, como 2001:db8:1234::/48',
  PORTA_NECESSARIA: 'porta que deve continuar aberta, como 443',
  PERMISSAO_ANTERIOR:
    'o que você anotou no primeiro passo, no formato IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=0.0.0.0/0}]. ' +
    'Origem IPv6 vai em Ipv6Ranges=[{CidrIpv6=::/0}], e lista de prefixos, em PrefixListIds=[{PrefixListId=pl-0123456789abcdef0}]',
  NOME_DA_TRILHA: 'nome da trilha do CloudTrail',
  SELETORES_ANTERIORES: 'lista EventSelectors da cópia feita no primeiro passo, em JSON',
  NOME_DO_BUCKET_DE_REGISTROS: 'nome de um bucket só para os registros',
  NOME_NO_TERRAFORM: 'nome que o bloco tem no seu código Terraform',
} as const;

type Marker = keyof typeof MARKERS;

const MARKER_NAMES = Object.keys(MARKERS) as Marker[];

const IAM_NAME = '[\\w+=,.@-]{1,128}';

/** Formatos que a AWS aceita. */
const FORMATS = {
  region: format(32, '[a-z]{2}(?:-[a-z]+)+-\\d{1,2}'),
  iamName: format(128, IAM_NAME),
  policyArn: format(2048, `arn:aws:iam::(?:aws|\\d{12}):policy/(?:[\\w+=,.@-]+/)*${IAM_NAME}`),
  instanceId: format(19, 'i-[0-9a-f]{8,17}'),
  groupId: format(20, 'sg-[0-9a-f]{8,17}'),
  ruleId: format(21, 'sgr-[0-9a-f]{8,17}'),
  bucket: format(63, '[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]'),
  database: format(63, '[a-zA-Z][a-zA-Z0-9-]{0,62}'),
  trail: format(128, '[A-Za-z0-9][A-Za-z0-9._-]{2,127}'),
  accessKeyId: format(128, 'A[A-Z0-9]{15,127}'),
} as const;

const OWNER = {
  user: { flag: 'user-name', marker: 'NOME_DO_USUARIO' },
  group: { flag: 'group-name', marker: 'NOME_DO_GRUPO' },
  role: { flag: 'role-name', marker: 'NOME_DO_PAPEL' },
} as const satisfies Record<string, { flag: string; marker: Marker }>;
type OwnerType = keyof typeof OWNER;

function isOwnerType(value: string | undefined): value is OwnerType {
  return value !== undefined && Object.hasOwn(OWNER, value);
}

function resolve(target: AwsTarget) {
  const pick = (value: string | undefined, accepts: (value: string) => boolean, marker: Marker): string =>
    value !== undefined && accepts(value) ? value : marker;
  const ownerType: OwnerType = isOwnerType(target.ownerType) ? target.ownerType : 'role';
  return {
    region: pick(target.region, FORMATS.region, 'REGIAO'),
    ownerType,
    owner: pick(target.ownerName, FORMATS.iamName, OWNER[ownerType].marker),
    role: pick(target.ownerName, FORMATS.iamName, 'NOME_DO_PAPEL'),
    user: pick(target.ownerName, FORMATS.iamName, 'NOME_DO_USUARIO'),
    /** Nula quando a política é pronta. */
    inlinePolicy: target.inlinePolicy === undefined ? null : pick(target.inlinePolicy, FORMATS.iamName, 'NOME_DA_POLITICA'),
    policyArn: pick(target.policyArn, FORMATS.policyArn, 'ARN_DA_POLITICA_ATUAL'),
    instanceId: pick(target.instanceId, FORMATS.instanceId, 'ID_DA_MAQUINA'),
    groupId: pick(target.groupId, FORMATS.groupId, 'ID_DO_GRUPO'),
    ruleId: pick(target.ruleId, FORMATS.ruleId, 'ID_DA_REGRA'),
    bucket: pick(target.bucket, FORMATS.bucket, 'NOME_DO_BUCKET'),
    database: pick(target.database, FORMATS.database, 'NOME_DO_BANCO'),
    accessKeyId: pick(target.accessKeyId, FORMATS.accessKeyId, 'ID_DA_CHAVE'),
    allowedRange: target.isIpv6 === true ? 'FAIXA_DE_IPV6' : pick(target.allowedRange, isRestrictedRange, 'FAIXA_DE_IP'),
    isIpv6: target.isIpv6 === true,
    trail: pick(target.trailName, FORMATS.trail, 'NOME_DA_TRILHA'),
    trailGaps: target.trailName === undefined ? null : (target.trailGaps ?? []),
    port:
      target.port !== undefined && Number.isInteger(target.port) && target.port >= 1 && target.port <= 65_535
        ? String(target.port)
        : 'PORTA_NECESSARIA',
  };
}

type Values = ReturnType<typeof resolve>;
type Flags = Readonly<Record<string, string | true>>;

/** `name` é sempre texto deste arquivo. O valor vai colado à opção com "=": solto, um que comece com "-" ou "=" seria mal lido. */
function aws(name: string, flags: Flags = {}): string {
  const options = Object.entries(flags).map(([flag, value]) => (value === true ? `--${flag}` : `--${flag}=${quoteShell(value)}`));
  return [`aws ${name}`, ...options].join(' \\\n  ');
}

type Fix = Omit<AwsRemediation, 'ruleId' | 'placeholders'>;

const EDIT_NOTE = 'Não cole como bloco novo: leve só as linhas mostradas para o bloco que já existe no seu código.';

const STILL_CONNECTED =
  'Quem já está conectado pode continuar dentro depois deste conserto. Trate a máquina como invadida: guarde uma cópia do ' +
  'disco (snapshot) e troque as senhas e chaves que estavam nela.';

const describeRule = ({ region, ruleId }: Values): string =>
  aws('ec2 describe-security-group-rules', { region, 'security-group-rule-ids': ruleId });

const permission = ({ port, allowedRange, isIpv6 }: Values): string =>
  `IpProtocol=tcp,FromPort=${port},ToPort=${port},${isIpv6 ? `Ipv6Ranges=[{CidrIpv6=${allowedRange}}]` : `IpRanges=[{CidrIp=${allowedRange}}]`}`;

const allowIngress = ({ region, groupId }: Values, ipPermissions: string): string =>
  aws('ec2 authorize-security-group-ingress', { region, 'group-id': groupId, 'ip-permissions': ipPermissions });

/** Troca a regra aberta por uma de origem conhecida. A nova entra antes, para o trabalho não parar. */
function replaceRule(v: Values, allowNote: string, risk: string): Fix {
  return {
    aws: [
      { note: 'Anote protocolo, portas e origem de hoje. Você precisa disso para desfazer.', command: describeRule(v) },
      { note: allowNote, command: allowIngress(v, permission(v)) },
      {
        note: 'Teste o acesso novo e só então apague a regra aberta.',
        command: aws('ec2 revoke-security-group-ingress', { region: v.region, 'group-id': v.groupId, 'security-group-rule-ids': v.ruleId }),
      },
    ],
    terraform: {
      action: 'edit',
      note: `${EDIT_NOTE} Se a regra está num bloco ingress dentro de aws_security_group, mude lá a porta e a origem.`,
      code: hcl`resource "aws_vpc_security_group_ingress_rule" "NOME_NO_TERRAFORM" {
  security_group_id = ${v.groupId}
  `.concat(v.isIpv6 ? 'cidr_ipv6' : 'cidr_ipv4', hcl`         = ${v.allowedRange}
  ip_protocol       = "tcp"
  from_port         = ${v.port}
  to_port           = ${v.port}
}
`),
    },
    risk,
    ifCompromised: STILL_CONNECTED,
    undo: {
      note: 'Use o que anotou no primeiro passo. Isso reabre a entrada para a internet, e a regra ganha um ID novo.',
      steps: [{ note: 'Recria a regra anterior.', command: allowIngress(v, 'PERMISSAO_ANTERIOR') }],
    },
    verify: {
      command: aws('ec2 describe-security-group-rules', { region: v.region, filters: `Name=group-id,Values=${v.groupId}` }),
      expected: `${v.ruleId} não aparece mais, e nenhuma regra de entrada mostra 0.0.0.0/0 nem ::/0 nessas portas.`,
    },
  };
}

const BLOCK_ALL = 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true';

function blockPublicAccess(v: Values, ifCompromised?: string): Fix {
  const onBucket = (action: string, flags: Flags = {}): string => aws(`s3api ${action}`, { bucket: v.bucket, ...flags });
  return {
    aws: [
      {
        note: 'Anote como está hoje. Se responder NoSuchPublicAccessBlockConfiguration, não há bloqueio nenhum no bucket.',
        command: onBucket('get-public-access-block'),
      },
      {
        note: 'Ligue as quatro opções. Fecha na hora o acesso público que vem da política e da ACL.',
        command: onBucket('put-public-access-block', { 'public-access-block-configuration': BLOCK_ALL }),
      },
    ],
    terraform: {
      action: 'add',
      note: 'Se já houver um aws_s3_bucket_public_access_block para este bucket, mude as quatro linhas dele em vez de colar.',
      code: hcl`resource "aws_s3_bucket_public_access_block" "fechado" {
  bucket                  = ${v.bucket}
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}
`,
    },
    risk:
      'Site, imagem ou arquivo que as pessoas abrem direto pelo endereço do bucket para de abrir. Outra conta que entra por ' +
      'uma política pública também perde o acesso. Links assinados (presigned URLs) e contas com acesso próprio continuam. ' +
      'Um site servido pelo CloudFront continua se usa Origin Access Control.',
    ...(ifCompromised === undefined ? {} : { ifCompromised }),
    undo: {
      note: 'Tira o bloqueio inteiro do bucket. Se havia opções ligadas antes, ligue só aquelas. Confirme que não há dado pessoal nele.',
      steps: [{ note: 'Remove o bloqueio do bucket. O da conta, se houver, continua valendo.', command: onBucket('delete-public-access-block') }],
    },
    verify: { command: onBucket('get-public-access-block'), expected: 'As quatro opções mostram true.' },
  };
}

interface PolicyTexts {
  readonly risk: string;
  readonly ifCompromised: string;
}

/** Troca uma política por outra mais estreita, na pessoa, no grupo ou no papel. */
function replacePolicy(v: Values, { risk, ifCompromised }: PolicyTexts): Fix {
  const { ownerType, inlinePolicy } = v;
  const who = { [OWNER[ownerType].flag]: v.owner };
  const attach = (arn: string): string => aws(`iam attach-${ownerType}-policy`, { ...who, 'policy-arn': arn });
  const list =
    inlinePolicy === null
      ? aws(`iam list-attached-${ownerType}-policies`, who)
      : aws(`iam list-${ownerType}-policies`, who);
  return {
    aws: [
      inlinePolicy === null
        ? { note: 'Veja as políticas de hoje e guarde a resposta.', command: list }
        : {
            note: 'Guarde uma cópia da política. Sem ela, não dá para desfazer.',
            command: `${aws(`iam get-${ownerType}-policy`, { ...who, 'policy-name': inlinePolicy, query: 'PolicyDocument', output: 'json' })} > politica-antes.json`,
          },
      {
        note:
          'Dê primeiro a política específica, para o trabalho não parar. Se a de hoje também nega algo ("Effect": "Deny"), leve essa ' +
          'parte para a nova: sem ela, outra política da mesma identidade pode passar a valer mais.',
        command: attach('ARN_DA_POLITICA_ESPECIFICA'),
      },
      {
        note: 'Confirme que o trabalho funciona e só então retire a política ampla.',
        command:
          inlinePolicy === null
            ? aws(`iam detach-${ownerType}-policy`, { ...who, 'policy-arn': v.policyArn })
            : aws(`iam delete-${ownerType}-policy`, { ...who, 'policy-name': inlinePolicy }),
      },
    ],
    terraform: {
      action: 'edit',
      note:
        inlinePolicy === null
          ? `${EDIT_NOTE} Troque a política no bloco que hoje dá a ampla.`
          : 'Apague o bloco da política embutida e ponha este no lugar.',
      code: terraformAttachment(ownerType, v.owner),
    },
    risk,
    ifCompromised,
    undo: {
      note: 'Quem faz isto precisa ainda ter permissão para mudar o IAM. Devolve o acesso retirado, e com ele a falha.',
      steps: [
        inlinePolicy === null
          ? { note: 'Devolve a política.', command: attach(v.policyArn) }
          : {
              note: 'Devolve a política, a partir da cópia.',
              command: aws(`iam put-${ownerType}-policy`, { ...who, 'policy-name': inlinePolicy, 'policy-document': 'file://politica-antes.json' }),
            },
      ],
    },
    verify: { command: list, expected: `A lista não mostra mais ${inlinePolicy ?? v.policyArn}.` },
  };
}

function terraformAttachment(ownerType: OwnerType, owner: string): string {
  switch (ownerType) {
    case 'user':
      return hcl`resource "aws_iam_user_policy_attachment" "NOME_NO_TERRAFORM" {
  user       = ${owner}
  policy_arn = "ARN_DA_POLITICA_ESPECIFICA"
}
`;
    case 'group':
      return hcl`resource "aws_iam_group_policy_attachment" "NOME_NO_TERRAFORM" {
  group      = ${owner}
  policy_arn = "ARN_DA_POLITICA_ESPECIFICA"
}
`;
    case 'role':
      return hcl`resource "aws_iam_role_policy_attachment" "NOME_NO_TERRAFORM" {
  role       = ${owner}
  policy_arn = "ARN_DA_POLITICA_ESPECIFICA"
}
`;
  }
}

/** O usuário raiz só se conserta entrando com ele no console. */
function onlyByRoot(field: string, why: string, texts: Pick<Fix, 'risk' | 'ifCompromised'>, expected: string, undoNote: string): Fix {
  const command = aws('iam get-account-summary', { query: `SummaryMap.${field}` });
  return {
    aws: [{ note: `${why} Este comando só mostra como está hoje.`, command }],
    terraform: { action: 'edit', note: 'O Terraform não mexe no usuário raiz.', code: '# Não há bloco para isto. Faça pelo console.\n' },
    ...texts,
    undo: { note: undoNote, steps: [{ note: 'Mostra como ficou.', command }] },
    verify: { command, expected },
  };
}

const describeInstance = ({ region, instanceId }: Values, query: string): string =>
  aws('ec2 describe-instances', { region, 'instance-ids': instanceId, query });

const describeDatabase = ({ region, database }: Values, query: string): string =>
  aws('rds describe-db-instances', { region, 'db-instance-identifier': database, query });

const modifyDatabase = ({ region, database }: Values, flags: Flags): string =>
  aws('rds modify-db-instance', { region, 'db-instance-identifier': database, ...flags });

/** Troca "*" por uma conta ou um papel em toda permissão aberta sem condição, a única que o achado acusa. O resto fica como está. */
const CLOSE_TRUST =
  'def aberta: has("NotPrincipal") or (.Principal | if type == "object" then ([.AWS] | flatten | index("*")) != null else . == "*" end);' +
  ' .Statement |= ([.] | flatten | map(if .Effect == "Allow" and ((.Condition // {}) == {}) and aberta' +
  ' then del(.NotPrincipal) | .Principal = {AWS: $quem} else . end))';

function createTrail(v: Values): Fix {
  return {
    aws: [
      {
        note: 'Veja as trilhas que já existem, inclusive em outras regiões. Se houver uma, complete-a: a segunda cópia dos mesmos registros é cobrada.',
        command: aws('cloudtrail describe-trails'),
      },
      {
        note:
          'Se não há nenhuma, crie. O bucket precisa de uma política que deixe o CloudTrail gravar: criar a trilha pelo console já ' +
          'prepara o bucket e a política para você.',
        command: aws('cloudtrail create-trail', {
          region: v.region,
          name: 'NOME_DA_TRILHA',
          's3-bucket-name': 'NOME_DO_BUCKET_DE_REGISTROS',
          'is-multi-region-trail': true,
          'enable-log-file-validation': true,
        }),
      },
      { note: 'Ligue a gravação. A trilha criada pela linha de comando nasce desligada.', command: aws('cloudtrail start-logging', { region: v.region, name: 'NOME_DA_TRILHA' }) },
    ],
    terraform: {
      action: 'add',
      note:
        'O bucket precisa existir, com uma política que deixe o serviço cloudtrail.amazonaws.com gravar nele. Se já houver uma ' +
        'trilha, acrescente a linha is_multi_region_trail a ela em vez de colar.',
      code: `resource "aws_cloudtrail" "toda_a_conta" {
  name                          = "NOME_DA_TRILHA"
  s3_bucket_name                = "NOME_DO_BUCKET_DE_REGISTROS"
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true
}
`,
    },
    risk: 'Nada para de funcionar: a trilha só registra.',
    cost:
      'A primeira cópia das ações de administração em cada região não é cobrada. O espaço no S3 é. Uma segunda trilha com as ' +
      'mesmas ações, e o registro de leitura e gravação de dados, são cobrados por volume.',
    undo: {
      note: 'O que já foi gravado continua no bucket.',
      steps: [{ note: 'Para a gravação.', command: aws('cloudtrail stop-logging', { region: v.region, name: 'NOME_DA_TRILHA' }) }],
    },
    verify: {
      command: aws('cloudtrail get-trail-status', { region: v.region, name: 'NOME_DA_TRILHA', query: 'IsLogging' }),
      expected: 'A resposta é true.',
    },
  };
}

/** Consertar a trilha que existe não gera uma segunda cópia dos registros, que seria cobrada. */
function completeTrail(v: Values, gaps: readonly TrailGap[]): Fix {
  const { region, trail } = v;
  const selectors = aws('cloudtrail get-event-selectors', { region, 'trail-name': trail });
  const status = aws('cloudtrail get-trail-status', { region, name: trail, query: 'IsLogging' });
  const has = (gap: TrailGap): boolean => gaps.includes(gap);
  return {
    aws: [
      { note: 'Guarde o que a trilha grava hoje. Você precisa disso para desfazer.', command: `${selectors} > seletores-antes.json` },
      ...(has('one-region')
        ? [{ note: 'Faça a trilha valer para todas as regiões.', command: aws('cloudtrail update-trail', { region, name: trail, 'is-multi-region-trail': true }) }]
        : []),
      ...(has('some-events')
        ? [
            {
              note:
                'Grave leituras e mudanças. O comando troca a lista inteira: se a cópia do primeiro passo mostra DataResources ou ' +
                'AdvancedEventSelectors, junte essa parte antes, ou ela deixa de ser gravada.',
              command: aws('cloudtrail put-event-selectors', { region, 'trail-name': trail, 'event-selectors': 'ReadWriteType=All,IncludeManagementEvents=true' }),
            },
          ]
        : []),
      ...(has('stopped') ? [{ note: 'Ligue a gravação.', command: aws('cloudtrail start-logging', { region, name: trail }) }] : []),
    ],
    terraform: {
      action: 'edit',
      note: `${EDIT_NOTE} Se ele usa advanced_event_selector, tire de lá o campo readOnly em vez de pôr event_selector.`,
      code: hcl`resource "aws_cloudtrail" "NOME_NO_TERRAFORM" {
  name = ${trail}
  # Mantenha o resto do bloco como está.
  enable_logging        = true
  is_multi_region_trail = true

  event_selector {
    read_write_type           = "All"
    include_management_events = true
  }
}
`,
    },
    risk: 'Nenhum programa para de funcionar. O que era gravado de dados some se você não o juntar à lista nova.',
    cost:
      'A primeira cópia das ações de administração em cada região não é cobrada. Se outra trilha já grava as mesmas ações, a segunda ' +
      'cópia é. Mais registros também ocupam mais espaço no S3.',
    undo: {
      note: 'O que já foi gravado continua no bucket. Se a trilha valia para uma região só ou estava desligada, volte isso pelo console.',
      steps: [
        {
          note: 'Só se a cópia mostra EventSelectors: volta a lista anterior.',
          command: aws('cloudtrail put-event-selectors', { region, 'trail-name': trail, 'event-selectors': 'SELETORES_ANTERIORES' }),
        },
      ],
    },
    verify: has('stopped')
      ? { command: status, expected: 'A resposta é true.' }
      : { command: selectors, expected: 'ReadWriteType mostra All, e IncludeManagementEvents mostra true.' },
  };
}

/** Uma entrada por regra: criar regra no catálogo sem escrever o conserto dela não compila. */
const FIXES: Readonly<Record<AwsRuleId, (values: Values) => Fix>> = {
  'SEN-AWS-001': () =>
    onlyByRoot(
      'AccountMFAEnabled',
      'Não há comando para isto. Entre no console com o usuário raiz, clique no nome da conta, em "Security credentials", e ative a MFA.',
      {
        risk: 'Nada para de funcionar. Se você perder o aparelho da segunda etapa, recuperar a conta demora: cadastre dois.',
        ifCompromised:
          'Troque a senha do usuário raiz e a do e-mail dele antes de tudo. Confira o telefone e o e-mail cadastrados na conta, ' +
          'apague chaves que não reconhece e fale com o suporte da AWS.',
      },
      'A resposta é 1.',
      'Não desfaça. Sem a segunda etapa, só a senha protege a conta inteira.',
    ),

  'SEN-AWS-002': () =>
    onlyByRoot(
      'AccountAccessKeysPresent',
      'Só o próprio usuário raiz apaga a chave. Entre no console com ele, abra "Security credentials", desative a chave e, dias depois, apague.',
      {
        risk: 'O programa que ainda usa esta chave para de funcionar. Desativar dá para voltar atrás; apagar, não.',
        ifCompromised:
          'Desative a chave agora, sem esperar. Depois, troque a senha do usuário raiz e procure no CloudTrail o que ela fez. ' +
          'Quem a teve pode ter criado usuários, papéis e chaves.',
      },
      'A resposta é 0. Enquanto a chave estiver só desativada, pode continuar em 1.',
      'Enquanto a chave está só desativada, dá para ativar de novo na mesma tela. Prefira passar o programa para um papel.',
    ),

  'SEN-AWS-003': (v) =>
    replacePolicy(v, {
      risk:
        'A pessoa ou o grupo perde tudo o que a política específica não cobre. Confira antes se outra pessoa consegue ' +
        'administrar a conta: sem ninguém, sobra só o usuário raiz.',
      ifCompromised:
        'Não reconhece este usuário ou grupo? Pule o passo que dá a política específica e retire a ampla agora. Desative também ' +
        'as chaves de acesso e a senha do usuário. Quem teve esse acesso pode ter criado outros usuários e papéis.',
    }),

  'SEN-AWS-004': (v) =>
    replacePolicy(v, {
      risk: 'Todo programa que usa este papel pode falhar com "AccessDenied" se faltar alguma permissão. Teste fora do horário de uso.',
      ifCompromised:
        'Retire a política ampla agora, sem dar a específica. A credencial que alguém já pegou continua valendo, com as permissões ' +
        'novas, até vencer: no console, em "Revoke sessions" do papel, encerre as sessões antigas.',
    }),

  'SEN-AWS-005': (v) =>
    replacePolicy(v, {
      risk:
        'Publicações e automações que entregam ou assumem papéis fora da lista nova falham com "AccessDenied". Liste na política ' +
        'específica cada papel necessário.',
      ifCompromised:
        'Não reconhece quem tem esta permissão? Pule o passo que dá a política específica e retire a atual agora. Quem a teve ' +
        'pode ter criado chaves e senhas de outros usuários: confira todas.',
    }),

  'SEN-AWS-006': (v) => {
    const readTrust = aws('iam get-role', { 'role-name': v.role, query: 'Role.AssumeRolePolicyDocument', output: 'json' });
    const writeTrust = (file: string): string =>
      aws('iam update-assume-role-policy', { 'role-name': v.role, 'policy-document': `file://${file}` });
    return {
      aws: [
        { note: 'Guarde uma cópia da relação de confiança.', command: `${readTrust} > confianca-antes.json` },
        {
          note: 'Prepare a versão fechada, usando o programa jq. Nada muda na nuvem ainda.',
          command: `jq --arg quem ARN_DE_QUEM_PRECISA ${quoteShell(CLOSE_TRUST)} confianca-antes.json > confianca-nova.json`,
        },
        { note: 'Confira a diferença. Só Principal ou NotPrincipal pode mudar.', command: 'diff <(jq -S . confianca-antes.json) <(jq -S . confianca-nova.json)' },
        { note: 'Aplique.', command: writeTrust('confianca-nova.json') },
      ],
      terraform: {
        action: 'edit',
        note: `${EDIT_NOTE} Mantenha as outras permissões da relação de confiança.`,
        code: hcl`resource "aws_iam_role" "NOME_NO_TERRAFORM" {
  name = ${v.role}

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { AWS = "ARN_DE_QUEM_PRECISA" }
    }]
  })
}
`,
      },
      risk: 'Quem assume o papel de uma conta que não está na lista nova recebe "AccessDenied". Liste antes quem usa, pelo CloudTrail.',
      ifCompromised:
        'Aplique agora, com a sua própria conta no lugar de quem precisa. Depois, no console, encerre as sessões antigas do papel em ' +
        '"Revoke sessions": a credencial já emitida continua valendo até vencer.',
      undo: {
        note: 'Isso reabre o papel para qualquer conta da AWS.',
        steps: [{ note: 'Volta a relação de confiança anterior.', command: writeTrust('confianca-antes.json') }],
      },
      verify: { command: readTrust, expected: 'Nenhum Principal mostra "*" sem uma Condition junto.' },
    };
  },

  'SEN-AWS-007': (v) => {
    const flags = { 'user-name': v.user, 'access-key-id': v.accessKeyId };
    return {
      aws: [
        { note: 'Veja quando e em que serviço a chave foi usada por último.', command: aws('iam get-access-key-last-used', { 'access-key-id': v.accessKeyId }) },
        { note: 'Desative a chave, sem apagar. Dá para voltar atrás.', command: aws('iam update-access-key', { ...flags, status: 'Inactive' }) },
        { note: 'Só depois de alguns dias sem nada quebrar, apague. Este passo não tem volta.', command: aws('iam delete-access-key', flags) },
      ],
      terraform: {
        action: 'delete',
        note: 'Antes de apagar o bloco, ponha status = "Inactive" nele, aplique e espere alguns dias. Apagar não tem volta.',
        code: `# Procure o bloco da chave deste usuário e apague:
${hcl`# resource "aws_iam_access_key" "NOME_NO_TERRAFORM" {
#   user = ${v.user}
# }
`}`,
      },
      risk: 'O programa, o servidor ou a automação que ainda usa esta chave para de se autenticar.',
      ifCompromised:
        'Desative agora, sem esperar. A credencial temporária criada com a chave pode valer por até 36 horas: para cortar também essa, ' +
        'tire as permissões do usuário. Não apague nada enquanto investiga.',
      undo: {
        note: 'Vale só enquanto a chave não foi apagada. Depois disso, é preciso criar outra.',
        steps: [{ note: 'Ativa a chave de novo.', command: aws('iam update-access-key', { ...flags, status: 'Active' }) }],
      },
      verify: {
        command: aws('iam list-access-keys', { 'user-name': v.user }),
        expected: `A chave ${v.accessKeyId} mostra Inactive, ou não aparece mais.`,
      },
    };
  },

  'SEN-AWS-008': (v) => {
    const setTokens = (value: string): string =>
      aws('ec2 modify-instance-metadata-options', { region: v.region, 'instance-id': v.instanceId, 'http-tokens': value });
    const show = describeInstance(v, 'Reservations[].Instances[].MetadataOptions');
    return {
      aws: [
        { note: 'Anote as opções de hoje.', command: show },
        { note: 'Exija o IMDSv2. Vale na hora, sem desligar a máquina.', command: setTokens('required') },
      ],
      terraform: {
        action: 'edit',
        note: EDIT_NOTE,
        code: `resource "aws_instance" "NOME_NO_TERRAFORM" {
  # Mantenha o resto do bloco como está.

  metadata_options {
    http_tokens = "required"
  }
}
`,
      },
      risk:
        'Programa antigo que pega a credencial do jeito velho para de se autenticar. Atualize o SDK ou a AWS CLI dentro da máquina ' +
        'antes. Programa em contêiner pode precisar de HttpPutResponseHopLimit igual a 2.',
      ifCompromised:
        'A credencial que alguém já pegou continua valendo até vencer. No console, encerre as sessões antigas do papel da máquina em ' +
        '"Revoke sessions".',
      undo: { note: 'Volta a aceitar o jeito antigo.', steps: [{ note: 'Deixa de exigir o IMDSv2.', command: setTokens('optional') }] },
      verify: { command: show, expected: 'HttpTokens mostra required, e State mostra applied.' },
    };
  },

  'SEN-AWS-009': (v) => (v.trailGaps === null ? createTrail(v) : completeTrail(v, v.trailGaps)),

  'SEN-NET-001': (v) =>
    replaceRule(
      v,
      'Libere só a porta usada, só para a origem conhecida. Se for um site público, use 0.0.0.0/0 apenas na porta do site.',
      'Tudo o que entrava por esta regra e não estiver na porta e na origem escolhidas para: site, SSH, ping. As outras regras do ' +
        'grupo continuam valendo. Vale para todas as máquinas que usam o grupo.',
    ),
  'SEN-NET-002': (v) =>
    replaceRule(
      v,
      'Só se não puder usar o Session Manager: libere a porta de administração apenas para o seu endereço.',
      'SSH ou RDP de fora da origem escolhida deixa de conectar. Com o Session Manager, entre com aws ssm start-session. As outras ' +
        'portas da mesma regra também fecham. Vale para todas as máquinas que usam o grupo.',
    ),
  'SEN-NET-004': (v) =>
    replaceRule(
      v,
      'Deixe a porta do banco aberta só para a rede da aplicação.',
      'Programa, relatório ou pessoa que conecta ao banco de fora da faixa escolhida para de conectar. Vale para todas as máquinas ' +
        'e bancos que usam o grupo.',
    ),

  'SEN-NET-003': (v) => {
    const show = describeInstance(v, 'Reservations[].Instances[].NetworkInterfaces[].{Placa:NetworkInterfaceId,IPv4:Association,IPv6:Ipv6Addresses}');
    const onInterface = (flags: Flags): string =>
      aws('ec2 modify-network-interface-attribute', { region: v.region, 'network-interface-id': 'ID_DA_PLACA', ...flags });
    return {
      aws: [
        { note: 'Anote a placa e os endereços. IpOwnerId igual a amazon é IP sorteado; com o número da sua conta, é Elastic IP.', command: show },
        { note: 'Se o IP é sorteado, tire da placa.', command: onInterface({ 'no-associate-public-ip-address': true }) },
        {
          note: 'Se é Elastic IP, solte da máquina. O ID da associação aparece em aws ec2 describe-addresses.',
          command: aws('ec2 disassociate-address', { region: v.region, 'association-id': 'ID_DA_ASSOCIACAO' }),
        },
        {
          note: 'Só se a máquina também tiver IPv6: tire cada endereço.',
          command: aws('ec2 unassign-ipv6-addresses', { region: v.region, 'network-interface-id': 'ID_DA_PLACA', 'ipv6-addresses': 'ENDERECO_IPV6' }),
        },
      ],
      terraform: {
        action: 'edit',
        note: `${EDIT_NOTE} Atenção: o Terraform recria a máquina para mudar esta linha, e o disco raiz é apagado junto. Guarde antes uma cópia do disco (snapshot), ou ` +
          'faça a mudança pela linha de comando, que não recria. Leia o plano antes de aplicar. Apague também os blocos aws_eip que citam esta máquina.',
        code: `resource "aws_instance" "NOME_NO_TERRAFORM" {
  # Mantenha o resto do bloco como está.
  associate_public_ip_address = false
}
`,
      },
      risk:
        'Quem acessa a máquina pelo IP público perde o acesso, e ela perde a saída para a internet, como atualizações. O IP sorteado ' +
        'não volta: a AWS sorteia outro. Pelo Terraform, a máquina é apagada e criada de novo, e o que está no disco raiz se perde.',
      cost:
        'Endereço IPv4 público é cobrado por hora, em uso ou não. Um Elastic IP solto continua cobrado até ser liberado com aws ec2 ' +
        'release-address. NAT Gateway e balanceador de carga, que costumam ficar no lugar, também são pagos.',
      undo: {
        note: 'A máquina recebe um IP novo, que é cobrado, e volta para a internet. Atualize o DNS e o que apontava para o antigo.',
        steps: [{ note: 'Pede outro IP público.', command: onInterface({ 'associate-public-ip-address': true }) }],
      },
      verify: { command: show, expected: 'Nenhuma placa mostra IPv4 nem IPv6.' },
    };
  },

  'SEN-STO-001': (v) =>
    blockPublicAccess(
      v,
      'Considere que o que estava público já foi copiado, e troque senhas e chaves que estavam nos arquivos. Cópias em cache na ' +
        'internet podem seguir abertas por mais um tempo.',
    ),
  'SEN-STO-002': (v) => blockPublicAccess(v),

  'SEN-STO-003': (v) => {
    const setOwnership = (value: string): string =>
      aws('s3api put-bucket-ownership-controls', { bucket: v.bucket, 'ownership-controls': `Rules=[{ObjectOwnership=${value}}]` });
    return {
      aws: [
        {
          note: 'Veja quem tem acesso pela ACL do bucket. Quem só tinha acesso arquivo por arquivo não aparece e vai perder.',
          command: aws('s3api get-bucket-acl', { bucket: v.bucket }),
        },
        {
          note: 'Desligue as ACLs. Se a AWS recusar, a ACL do bucket ainda dá acesso a outra conta: passe esse acesso para a política antes.',
          command: setOwnership('BucketOwnerEnforced'),
        },
      ],
      terraform: {
        action: 'add',
        note: 'Se já houver um aws_s3_bucket_ownership_controls para este bucket, mude a linha dele em vez de colar.',
        code: hcl`resource "aws_s3_bucket_ownership_controls" "sem_acl" {
  bucket = ${v.bucket}

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}
`,
      },
      risk:
        'Quem só tinha permissão em arquivos específicos perde o acesso, e o programa que grava permissões por arquivo (ACL) recebe ' +
        'erro. Dê antes o acesso equivalente na política do bucket.',
      undo: {
        note: 'As permissões antigas por arquivo voltam a valer.',
        steps: [{ note: 'Volta a aceitar ACL.', command: setOwnership('BucketOwnerPreferred') }],
      },
      verify: { command: aws('s3api get-bucket-ownership-controls', { bucket: v.bucket }), expected: 'ObjectOwnership mostra BucketOwnerEnforced.' },
    };
  },

  'SEN-SQL-001': (v) => {
    const show = describeDatabase(v, 'DBInstances[].{Publico:PubliclyAccessible,Grupos:VpcSecurityGroups,Porta:Endpoint.Port,Pendente:PendingModifiedValues}');
    return {
      aws: [
        { note: 'Anote os grupos de segurança e veja se há mudança pendente: o próximo passo aplica todas de uma vez.', command: show },
        {
          note: 'Tire o banco da internet. Quem está dentro da rede continua entrando.',
          command: modifyDatabase(v, { 'no-publicly-accessible': true, 'apply-immediately': true }),
        },
      ],
      terraform: {
        action: 'edit',
        note: EDIT_NOTE,
        code: hcl`resource "aws_db_instance" "NOME_NO_TERRAFORM" {
  identifier = ${v.database}
  # Mantenha o resto do bloco como está.
  publicly_accessible = false
  apply_immediately   = true
}
`,
      },
      risk:
        'Aplicação, painel ou pessoa que conecta de fora da rede da AWS para de conectar. O nome do banco passa a apontar para o ' +
        'endereço interno, e quem guardou o IP antigo também perde o acesso.',
      ifCompromised:
        'Troque a senha do banco e só então reinicie, sabendo que ele sai do ar por alguns instantes: assim, quem já estava conectado cai.',
      undo: {
        note: 'O banco volta para a internet. Antes, deixe no grupo de segurança só a origem conhecida.',
        steps: [{ note: 'Volta o acesso público.', command: modifyDatabase(v, { 'publicly-accessible': true, 'apply-immediately': true }) }],
      },
      verify: { command: show, expected: 'Publico mostra false. Pode levar alguns minutos.' },
    };
  },

  'SEN-SQL-003': (v) => {
    const show = describeDatabase(v, 'DBInstances[].{Dias:BackupRetentionPeriod,Pendente:PendingModifiedValues}');
    return {
      aws: [
        {
          note: 'Peça 7 dias de backup. Vale na próxima janela de manutenção, porque ligar o backup tira o banco do ar por alguns instantes.',
          command: modifyDatabase(v, { 'backup-retention-period': '7' }),
        },
      ],
      terraform: {
        action: 'edit',
        note: EDIT_NOTE,
        code: hcl`resource "aws_db_instance" "NOME_NO_TERRAFORM" {
  identifier = ${v.database}
  # Mantenha o resto do bloco como está.
  backup_retention_period = 7
}
`,
      },
      risk: 'Não muda o acesso ao banco. Ao ligar o backup, o banco pode sair do ar por alguns instantes.',
      cost: 'A AWS não cobra o espaço de backup até o tamanho dos seus bancos na região. O que passar disso é cobrado por GB.',
      undo: {
        note: 'Voltar para zero apaga os backups automáticos que já existem.',
        steps: [{ note: 'Desliga o backup automático.', command: modifyDatabase(v, { 'backup-retention-period': '0' }) }],
      },
      verify: { command: show, expected: 'Dias mostra 7. Antes da janela de manutenção, o 7 aparece em Pendente.' },
    };
  },
};

export function awsRemediationFor(ruleId: AwsRuleId, target: AwsTarget = {}): AwsRemediation {
  const fix = FIXES[ruleId](resolve(target));
  return { ruleId, ...fix, placeholders: placeholdersIn(fix) };
}

function placeholdersIn({ aws: steps, terraform, undo, verify }: Fix): AwsRemediation['placeholders'] {
  const text = [...steps, ...undo.steps, verify].map(({ command }) => command).concat(terraform.code).join('\n');
  const words = new Set(text.match(/\w+/g));
  return MARKER_NAMES.filter((marker) => words.has(marker)).map((marker) => ({ marker, meaning: MARKERS[marker] }));
}

/** Indefinido quando a regra é desconhecida, o recurso não é da AWS ou só outro serviço muda o que o achado mostra. */
export function awsRemediationForFinding(finding: Finding, extra: AwsTarget = {}): AwsRemediation | undefined {
  const { ruleId, resource } = finding;
  if (!isAwsRuleId(ruleId) || resource.provider !== 'aws' || SSO_ROLE.test(finding.detail)) return undefined;
  return awsRemediationFor(ruleId, { ...targetOf(finding), ...extra });
}

/** Papel criado pelo IAM Identity Center: o IAM recusa a mudança, que é feita lá, no conjunto de permissões. */
const SSO_ROLE = /^role\/aws-reserved\//;

function isAwsRuleId(id: string): id is AwsRuleId {
  return Object.hasOwn(FIXES, id);
}

const GAP_IN_TEXT: readonly (readonly [string, TrailGap])[] = [
  ['está desligada', 'stopped'],
  ['só vale para uma região', 'one-region'],
  ['não grava todas as leituras e mudanças', 'some-events'],
];

function targetOf({ resource: { kind, id, name, location: region }, detail, exposes = [] }: Finding): AwsTarget {
  switch (kind) {
    case 'project': {
      const { ownerType, owner, inlinePolicy, policyArn, trail } = readAwsText(detail);
      if (trail !== undefined) {
        const said = detail.split('. ', 1)[0] ?? '';
        return { region: trail.region, trailName: trail.name, trailGaps: GAP_IN_TEXT.filter(([text]) => said.includes(text)).map(([, gap]) => gap) };
      }
      return { ownerType, ownerName: nameOnly(owner), inlinePolicy, policyArn };
    }
    case 'instance':
      return { region, instanceId: id.split('/').at(-1) };
    case 'firewall': {
      const [, groupId, ruleId] = /:security-group\/([^/]+)\/security-group-rule\/([^/]+)$/.exec(id) ?? [];
      // Cada regra tem uma origem só, menos a que usa lista de prefixos.
      return { region, groupId, ruleId, isIpv6: exposes.includes('internet por IPv6') && !exposes.includes('internet por IPv4') };
    }
    case 'bucket':
      return { bucket: name };
    case 'database':
      // O nome pode vir com a região junto, quando se repete.
      return { region, database: id.split(':').at(-1) };
    case 'service-account-key': {
      const [, user, accessKeyId] = /:user\/(.+)\/access-key\/([^/]+)$/.exec(id) ?? [];
      return { ownerName: nameOnly(user), accessKeyId };
    }
  }
}

/** Sem o caminho: "time/ana" vira "ana". */
function nameOnly(pathAndName: string | undefined): string | undefined {
  return pathAndName?.split('/').at(-1);
}
