import { z } from 'zod';

/** Só os campos usados. Os demais são ignorados, para a API poder evoluir sem quebrar a coleta. */
export const policySchema = z.object({
  bindings: z.array(z.object({ role: z.string(), members: z.array(z.string()).default([]) })).default([]),
  auditConfigs: z
    .array(
      z.object({
        service: z.string(),
        auditLogConfigs: z
          .array(z.object({ logType: z.string(), exemptedMembers: z.array(z.string()).default([]) }))
          .default([]),
      }),
    )
    .default([]),
});
export type Policy = z.infer<typeof policySchema>;

export const assetPageSchema = z.object({
  assets: z.array(z.unknown()).default([]),
  nextPageToken: z.string().optional(),
});

export const resourceAssetSchema = z.object({
  name: z.string(),
  assetType: z.string(),
  resource: z.object({ data: z.record(z.string(), z.unknown()), location: z.string().optional() }),
});
export type ResourceAsset = z.infer<typeof resourceAssetSchema>;

export const policyAssetSchema = z.object({ name: z.string(), assetType: z.string(), iamPolicy: policySchema });

/** O projeto, na mesma listagem dos recursos. O número vem como texto ou como número. */
export const projectSchema = z.object({ projectId: z.string(), projectNumber: z.coerce.string().regex(/^\d+$/) });

export const instanceSchema = z.object({
  name: z.string(),
  status: z.string().optional(),
  /** Toda máquina tem ao menos uma placa. Sem nenhuma na resposta, a máquina não pode passar por privada. */
  networkInterfaces: z
    .array(
      z.object({
        network: z.string().optional(),
        accessConfigs: z.array(z.object({ natIP: z.string().optional() })).default([]),
        ipv6AccessConfigs: z.array(z.object({ externalIpv6: z.string().optional() })).default([]),
      }),
    )
    .min(1),
  tags: z.object({ items: z.array(z.string()).default([]) }).optional(),
  serviceAccounts: z.array(z.object({ email: z.string(), scopes: z.array(z.string()).default([]) })).default([]),
  metadata: z
    .object({ items: z.array(z.object({ key: z.string(), value: z.string().optional() })).default([]) })
    .optional(),
  resourceStatus: z
    .object({
      effectiveInstanceMetadata: z.object({ serialPortEnableMetadataValue: z.boolean().optional() }).optional(),
    })
    .optional(),
  shieldedInstanceConfig: z.object({ enableSecureBoot: z.boolean().optional() }).optional(),
});
export type InstanceData = z.infer<typeof instanceSchema>;

const trafficSchema = z
  .object({
    IPProtocol: z.string().optional(),
    ipProtocol: z.string().optional(),
    ports: z.array(z.string()).optional(),
  })
  .refine((a) => a.IPProtocol !== undefined || a.ipProtocol !== undefined, 'protocolo ausente');
export type TrafficData = z.infer<typeof trafficSchema>;

/** Os valores padrão são os da API quando o campo não vem. */
export const firewallSchema = z
  .object({
  name: z.string(),
  direction: z.enum(['INGRESS', 'EGRESS']).default('INGRESS'),
  disabled: z.boolean().default(false),
  priority: z.number().default(1000),
  network: z.string().optional(),
  sourceRanges: z.array(z.string()).default([]),
  destinationRanges: z.array(z.string()).default([]),
  sourceTags: z.array(z.string()).default([]),
  sourceServiceAccounts: z.array(z.string()).default([]),
  targetTags: z.array(z.string()).default([]),
  targetServiceAccounts: z.array(z.string()).default([]),
  allowed: z.array(trafficSchema).default([]),
  denied: z.array(trafficSchema).default([]),
  logConfig: z.object({ enable: z.boolean().optional() }).optional(),
})
  // Toda regra libera ou bloqueia algo. Sem nenhum dos dois, a resposta veio incompleta.
  .refine(({ allowed, denied }) => allowed.length + denied.length > 0, 'regra sem tráfego');
export type FirewallData = z.infer<typeof firewallSchema>;

export const bucketSchema = z.object({
  name: z.string().optional(),
  iamConfiguration: z
    .object({
      publicAccessPrevention: z.string().optional(),
      uniformBucketLevelAccess: z.object({ enabled: z.boolean().optional() }).optional(),
    })
    .optional(),
});

export const databaseSchema = z.object({
  name: z.string(),
  instanceType: z.string().optional(),
  ipAddresses: z.array(z.object({ type: z.string().optional() })).default([]),
  settings: z.object({
    connectorEnforcement: z.string().optional(),
    ipConfiguration: z
      .object({
        ipv4Enabled: z.boolean().optional(),
        authorizedNetworks: z
          .array(
            z.object({
              value: z.string(),
              /** Data que não se entende não invalida a rede: na dúvida, ela ainda vale. */
              expirationTime: z.iso.datetime({ offset: true }).optional().catch(undefined),
            }),
          )
          .optional(),
        sslMode: z.string().optional(),
        requireSsl: z.boolean().optional(),
      })
      .default({}),
    backupConfiguration: z.object({ enabled: z.boolean().optional() }).default({}),
  }),
});
export type DatabaseData = z.infer<typeof databaseSchema>;

export const serviceAccountKeySchema = z.object({
  name: z.string(),
  keyType: z.string(),
  validAfterTime: z.iso.datetime({ offset: true }),
  validBeforeTime: z.iso.datetime({ offset: true }).optional(),
  disabled: z.boolean().default(false),
});
