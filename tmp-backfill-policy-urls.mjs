import "dotenv/config";
import process from "node:process";
import { prisma } from "./src/lib/prisma.ts";

const DOCS = {
  "Information Access Management Policy": "https://docs.google.com/document/d/1ZkIDacSbzg_OuGcaXmh23qDt8HqUHm84ADm6XT3UcFw/edit",
  "Data Encryption Policy": "https://docs.google.com/document/d/1BRFx8ynfR385LSsm7CcmI8vzEGgugurNRByscgh4wCg/edit",
  "Third-Party Risk Management Policy": "https://docs.google.com/document/d/14CCrL4HBFEU4wCM33yp_qCrXVZx3o_LdBsj9qaVD8l4/edit",
  "Audit Controls Policy": "https://docs.google.com/document/d/1GmddVizYYypi6AwPKfeaG7Q4hj28pTiTQ61KeQaIYCM/edit",
};

const org = await prisma.organization.findUnique({ where: { slug: "meridian" } });
if (!org) throw new Error('Organization "meridian" not found — refusing to touch anything.');

await prisma.organization.update({
  where: { id: org.id },
  data: { policyLibraryUrl: "https://drive.google.com/drive/folders/1YzQpFypotEa4FhfdyfqGwE13i5pchtcV" },
});

for (const [name, documentUrl] of Object.entries(DOCS)) {
  const { count } = await prisma.policy.updateMany({
    where: { organizationId: org.id, name },
    data: { documentUrl },
  });
  process.stdout.write(`${name}: updated ${count} row(s)\n`);
}

const policyCount = await prisma.policy.count({ where: { organizationId: org.id } });
process.stdout.write(`Meridian policy count after backfill: ${policyCount}\n`);

await prisma.$disconnect();
