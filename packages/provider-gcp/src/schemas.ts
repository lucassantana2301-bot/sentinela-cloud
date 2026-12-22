import { z } from 'zod';

/** Só os campos usados. Os demais são ignorados, para a API poder evoluir sem quebrar a coleta. */
export const policySchema = z.object({
  bindings: z.array(z.object({ role: z.string(), members: z.array(z.string()).default([]) })).default([]),
  auditConfigs: z
    .array(
      z.object({
        service: z.string(),
        auditLogConfigs: z.array(z.object({ logType: z.string() })).default([]),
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

export const instanceSchema = z.object({
  name: z.string(),
  networkInterfaces: z
    .array(
      z.object({
        accessConfigs: z.array(z.object({ natIP: z.string().optional() })).default([]),
        ipv6AccessConfigs: z.array(z.object({ externalIpv6: z.string().optional() })).default([]),
      }),
    )
    .default([]),
});

export const firewallSchema = z.object({
  name: z.string(),
  direction: z.enum(['INGRESS', 'EGRESS']).default('INGRESS'),
  disabled: z.boolean().default(false),
  sourceRanges: z.array(z.string()).default([]),
  allowed: z
    .array(
      z
        .object({
          IPProtocol: z.string().optional(),
          ipProtocol: z.string().optional(),
          ports: z.array(z.string()).optional(),
        })
        .refine((a) => a.IPProtocol !== undefined || a.ipProtocol !== undefined, 'protocolo ausente'),
    )
    .default([]),
});

export const bucketSchema = z.object({
  name: z.string().optional(),
  iamConfiguration: z.object({ publicAccessPrevention: z.string().optional() }).optional(),
});
