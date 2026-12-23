import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AWS_RULE_CATALOG } from '@sentinela/core';
import { AwsAccessError, createDemoAwsClient } from '@sentinela/provider-aws';
import { fakeServer, json } from '../../../packages/notify/test/fake-server.js';
import type { Answers } from '../../../packages/provider-aws/test/account.js';
import { allow, fakeAws, groupRule, groupRules, GROUP, identities, inline, machines, policy, user, vm } from '../../../packages/provider-aws/test/account.js';
import { EXIT } from '../src/exit.js';
import { parseScan } from '../src/scan-file.js';
import { cli, testHost, TOPIC } from './support.js';

const OTHER_ACCOUNT = { GetCallerIdentity: { Account: '999999999999', Arn: 'arn:aws:iam::999999999999:user/ana' } };
const hostWith = (answers: Answers = {}) => testHost({ createAwsClient: () => fakeAws(answers) });
const OPEN_SSH = groupRules(groupRule(22));

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'sentinela-aws-'));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe('varrer --aws --demo', () => {
  it('funciona sem conta, com os nomes da AWS e dizendo que é experimental', async () => {
    const { code, out, err } = await cli(['varrer', '--aws', '--demo']);
    expect([code, err]).toEqual([EXIT.ok, '']);
    expect(out).toContain('accounts/123456789012');
    expect(out).toContain('experimental e não foi testado numa conta real');
    expect(out).toMatch(/2\. Grupo de segurança site-web: tcp 22/);
    expect(out).toMatch(/4\. Papel app-site/);
    expect(out).toMatch(/5\. Conta 123456789012/);
    expect(out).not.toMatch(/google|gcloud|projeto/i);
    expect(out.split('\n').filter((line) => line.length > 80)).toEqual([]);
  });

  it('em JSON, grava uma varredura que o próprio Sentinela lê, e o aviso vai à parte', async () => {
    const { out, err } = await cli(['varrer', '--aws', '--demo', '--formato', 'json']);
    expect(err).toContain('experimental');
    const scan = parseScan(out, 'x.json');
    expect(scan.inventory).toMatchObject({ provider: 'aws', scope: 'accounts/123456789012' });
    expect(scan.findings.every(({ resource }) => resource.provider === 'aws')).toBe(true);
    expect(JSON.parse(out)).toMatchObject({ formatVersion: 2 });
  });

  it('em NDJSON, a linha cabe na mesma tabela', async () => {
    const { out } = await cli(['varrer', '--aws', '--demo', '--formato', 'ndjson']);
    expect(JSON.parse(out)).toMatchObject({ provider: 'aws', scope: 'accounts/123456789012' });
  });

  it('regras --aws lista as da AWS', async () => {
    const { out } = await cli(['regras', '--aws']);
    expect(out.match(/^SEN-\S+/gm)?.sort()).toEqual(AWS_RULE_CATALOG.map(({ id }) => id).sort());
  });
});

describe('opções', () => {
  it.each<[string, string[], string]>([
    ['--projeto com --aws', ['varrer', '--aws', '--projeto', 'projeto-teste'], '--projeto é do Google Cloud'],
    ['--perfil sem --aws', ['varrer', '--demo', '--perfil', 'x'], '--perfil só vale junto com --aws'],
    ['--regiao sem --aws', ['varrer', '--demo', '--regiao', 'sa-east-1'], '--regiao só vale junto com --aws'],
    ['--demo com --perfil', ['varrer', '--aws', '--demo', '--perfil', 'x'], 'tire --perfil e --regiao'],
    ['região inventada', ['varrer', '--aws', '--regiao', 'brasil'], 'Região inválida'],
    ['região vazia no meio', ['varrer', '--aws', '--regiao', 'sa-east-1,,us-east-1'], 'Região inválida'],
    ['perfil vazio', ['varrer', '--aws', '--perfil', ' '], 'Nome de perfil inválido'],
    ['vigiar', ['vigiar', '--aws', '--demo'], '--aws não vale para "vigiar"'],
  ])('%s é recusado antes de qualquer consulta', async (_name, argv, message) => {
    const createAwsClient = vi.fn(() => fakeAws());
    const { code, err } = await cli(argv, testHost({ createAwsClient }));
    expect(code).toBe(EXIT.usage);
    expect(err).toContain(message);
    expect(createAwsClient).not.toHaveBeenCalled();
  });

  it('leva o perfil e as regiões à consulta', async () => {
    const client = fakeAws({ DescribeRegions: { Regions: ['sa-east-1', 'us-east-1', 'eu-west-1'].map((RegionName) => ({ RegionName })) } });
    const createAwsClient = vi.fn(() => client);
    const { code, out, err } = await cli(['varrer', '--aws', '--perfil', 'leitura', '--regiao', 'us-east-1, sa-east-1'], testHost({ createAwsClient }));
    expect(code).toBe(EXIT.ok);
    expect(createAwsClient).toHaveBeenCalledWith('leitura');
    expect(client.calls.filter(({ operation }) => operation === 'DescribeInstances').map(({ region }) => region).sort()).toEqual(['sa-east-1', 'us-east-1']);
    expect(err).toContain('Região não verificada (eu-west-1)');
    expect(out).toContain('Varredura incompleta: 1 recurso sem verificação');
  });
});

describe('código de saída', () => {
  it('--falhar-em reprova pelo achado e também pela região que ficou de fora', async () => {
    const two = { DescribeRegions: { Regions: ['sa-east-1', 'us-east-1'].map((RegionName) => ({ RegionName })) } };
    expect((await cli(['varrer', '--aws', '--falhar-em', 'alta'], hostWith())).code).toBe(EXIT.ok);
    expect((await cli(['varrer', '--aws', '--falhar-em', 'alta'], hostWith(OPEN_SSH))).code).toBe(EXIT.findings);
    expect((await cli(['varrer', '--aws', '--falhar-em', 'alta', '--regiao', 'sa-east-1'], hostWith(two))).code).toBe(EXIT.findings);
  });

  it('--falhar-em reprova também a política que não deu para avaliar', async () => {
    const limited = policy(allow('*', '*', { Condition: { IpAddress: { 'aws:SourceIp': '198.51.100.0/24' } } }));
    const answers = { GetAccountAuthorizationDetails: identities({ UserDetailList: [user('ana', inline('UserPolicyList', { p: limited }))] }) };
    const { code, out, err } = await cli(['varrer', '--aws', '--falhar-em', 'alta'], hostWith(answers));
    expect(code).toBe(EXIT.findings);
    expect(err).toContain('Política não avaliada');
    expect(out).toContain('Varredura incompleta: 1 recurso sem verificação');
  });

  it('--falhar-em não reprova conta saudável com máquina privada desligada, mas o aviso fica', async () => {
    const vmOff = vm({ State: { Name: 'stopped' }, IamInstanceProfile: undefined, NetworkInterfaces: [{ Groups: [{ GroupId: GROUP }] }] });
    const { code, out, err } = await cli(['varrer', '--aws', '--falhar-em', 'baixa'], hostWith({ ...groupRules(), DescribeInstances: machines(vmOff) }));
    expect(code).toBe(EXIT.ok);
    expect(err).toContain('Uma máquina desligada');
    expect(out).not.toContain('Varredura incompleta');
  });

  it('sem permissão, para com 3, sem relatório, e diz o que falta', async () => {
    const GetAccountSummary = new AwsAccessError('Sem permissão para iam:GetAccountSummary.', { code: 'AccessDenied', status: 403, kind: 'denied' }, false);
    const { code, out, err } = await cli(['varrer', '--aws'], hostWith({ GetAccountSummary }));
    expect([code, out]).toEqual([EXIT.failure, '']);
    expect(err).toContain('iam:GetAccountSummary');
  });

  it('consulta que não termina: o prazo fala do login da AWS', async () => {
    const host = testHost({
      createAwsClient: () => ({ read: () => new Promise(() => undefined) }),
      startTimer: (_ms, onExpire) => {
        queueMicrotask(onExpire);
        return () => undefined;
      },
    });
    const { code, err } = await cli(['varrer', '--aws'], host);
    expect(code).toBe(EXIT.failure);
    expect(err).toContain('Confira a internet e o login da AWS');
  });
});

describe('--avisar e --anterior', () => {
  async function alertFrom(previous: string | undefined, answers: Answers) {
    const phone = await fakeServer(json(200, { id: 'x', event: 'message' }));
    try {
      const env = { SENTINELA_NTFY_TOPICO: TOPIC, SENTINELA_NTFY_SERVIDOR: phone.url };
      const host = testHost({ env, createAwsClient: () => fakeAws(answers) });
      const result = await cli(['varrer', '--aws', '--avisar', 'ntfy', ...(previous === undefined ? [] : ['--anterior', previous])], host);
      return { ...result, sent: phone.received.map(({ body }) => JSON.stringify(body)) };
    } finally {
      await phone.close();
    }
  }
  const save = async (name: string, answers: Answers): Promise<string> => {
    const file = join(folder, name);
    const { code } = await cli(['varrer', '--aws', '--formato', 'json', '--saida', file], hostWith(answers));
    expect(code).toBe(EXIT.ok);
    return file;
  };

  it('compara com a varredura anterior da mesma conta', async () => {
    const before = await save('antes.json', {});
    expect((await alertFrom(before, {})).err).toContain('Nenhum aviso enviado: nada grave mudou');
    const { err, sent } = await alertFrom(before, OPEN_SSH);
    expect(err).toContain('Aviso enviado por ntfy');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Porta de administração aberta para a internet');
  });

  it('o aviso conhece as regras da AWS e não identifica a conta', async () => {
    const { sent } = await alertFrom(undefined, { ...OPEN_SSH, GetAccountSummary: { SummaryMap: { AccountMFAEnabled: 0, AccountAccessKeysPresent: 1 } } });
    expect(sent[0]).toContain('Usuário raiz sem verificação em duas etapas');
    expect(sent[0]).not.toMatch(/123456789012|site-web|fora do catálogo/);
  });

  it('recusa a de outra conta, a do Google Cloud e a da AWS num projeto do Google', async () => {
    const other = await save('outra.json', OTHER_ACCOUNT);
    const refused = await alertFrom(other, {});
    expect([refused.code, refused.out]).toEqual([EXIT.usage, '']);
    expect(refused.err).toContain('é de outra conta');

    const google = join(folder, 'google.json');
    await writeFile(google, (await cli(['varrer', '--demo', '--formato', 'json'])).out);
    expect((await alertFrom(google, {})).code).toBe(EXIT.usage);

    const env = { SENTINELA_NTFY_TOPICO: TOPIC };
    const reverse = await cli(['varrer', '--demo', '--avisar', 'telegram', '--anterior', other], testHost({ env }));
    expect(reverse.code).toBe(EXIT.usage);
    expect(await readFile(other, 'utf8')).toContain('accounts/999999999999');
  });
});

it('a demonstração da CLI é a mesma do pacote', async () => {
  const { out } = await cli(['varrer', '--aws'], testHost({ createAwsClient: createDemoAwsClient }));
  expect(out).toBe((await cli(['varrer', '--aws', '--demo'])).out);
});
