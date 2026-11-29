import { prisma } from "../lib/prisma.js";
import type { TenantContext } from "../lib/tenant.js";

const DEFAULTS = { accessStaleAfterDays: 90, assessmentCadenceDays: 365, mfaRequired: false };

/**
 * `policyLibraryUrl` lives on `Organization`, not `OrganizationSettings` --
 * every org row already exists, so it needs no upsert-on-read fallback of
 * its own. Merged into the same response because the frontend treats both
 * as one "org settings" screen.
 */
export async function getOrgSettings(organizationId: number) {
  const [settings, org] = await Promise.all([
    prisma.organizationSettings.findUnique({ where: { organizationId } }),
    prisma.organization.findUnique({ where: { id: organizationId }, select: { policyLibraryUrl: true } }),
  ]);
  return {
    ...(settings ?? { organizationId, ...DEFAULTS, updatedAt: null }),
    policyLibraryUrl: org?.policyLibraryUrl ?? null,
  };
}

export type OrgSettingsInput = Partial<typeof DEFAULTS> & { policyLibraryUrl?: string | null };

export async function updateOrgSettings(ctx: TenantContext, input: OrgSettingsInput) {
  const { policyLibraryUrl, ...settingsInput } = input;

  const [settings, org] = await Promise.all([
    Object.keys(settingsInput).length > 0
      ? prisma.organizationSettings.upsert({
          where: { organizationId: ctx.organizationId },
          update: settingsInput,
          create: { organizationId: ctx.organizationId, ...DEFAULTS, ...settingsInput },
        })
      : prisma.organizationSettings.findUnique({ where: { organizationId: ctx.organizationId } }),
    policyLibraryUrl !== undefined
      ? prisma.organization.update({
          where: { id: ctx.organizationId }, data: { policyLibraryUrl }, select: { policyLibraryUrl: true },
        })
      : prisma.organization.findUnique({ where: { id: ctx.organizationId }, select: { policyLibraryUrl: true } }),
  ]);

  return {
    ...(settings ?? { organizationId: ctx.organizationId, ...DEFAULTS, updatedAt: null }),
    policyLibraryUrl: org?.policyLibraryUrl ?? null,
  };
}
