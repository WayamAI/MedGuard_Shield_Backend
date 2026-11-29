/**
 * Full database-level reset of the CEO-walkthrough presentation database:
 * `npm run demo:presentation:reset`.
 *
 * Distinct from `npm run db:demo:reset` (prisma/reset-demo.ts), which is a
 * row-scoped reset of the unrelated "Drishti Demo Healthcare" tenant inside
 * whatever database DATABASE_URL points at. This one drops and recreates
 * the *database itself* — only possible, and only ever run, against
 * `medguard_demo`, the one database audit rows can be deleted from (see the
 * `audit_delete_by_database_name` migration) and the one the CEO
 * walkthrough actually runs against. See docs/engineering/RUNBOOK.md.
 *
 * Guarded the same way `scripts/e2e-reset.ts` guards its own target: the
 * guard runs before any connection is opened, so a wrong DATABASE_URL never
 * needs a real database to be refused.
 */
import "dotenv/config";
import { execSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

const TARGET_DB = "medguard_demo";

function assertPresentationDatabase(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const dbName = url.split("/").pop()?.split("?")[0] ?? "";
  if (dbName !== TARGET_DB) {
    throw new Error(
      `Refusing to run demo:presentation:reset against database "${dbName}". ` +
        `The target must be exactly "${TARGET_DB}" — this command drops and recreates it.`,
    );
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run demo:presentation:reset with NODE_ENV=production.");
  }
  return url;
}

/** Ends every other backend connected to the target so DROP DATABASE doesn't block on them. */
async function terminateConnections(admin: Client, dbName: string): Promise<void> {
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [dbName],
  );
}

async function recreateDatabase(url: string, dbName: string): Promise<void> {
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await terminateConnections(admin, dbName);
    console.log(`[demo-reset] dropping database "${dbName}"...`);
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
    console.log(`[demo-reset] creating database "${dbName}"...`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }
}

/** The headline facts the demo script relies on, each checked directly against the fresh data. */
async function printChecklist(): Promise<void> {
  const { prisma } = await import("../src/lib/prisma.js");
  const { verifyAuditChain } = await import("../src/services/auditQueryService.js");
  const { login } = await import("../src/services/authService.js");

  const org = await prisma.organization.findUnique({ where: { slug: "meridian" } });
  if (!org) throw new Error("Meridian organization not found after seeding.");

  const billing = await prisma.asset.findFirst({ where: { organizationId: org.id, name: "Billing Engine DB" }, include: { risks: true } });
  const northwind = await prisma.vendor.findFirst({ where: { organizationId: org.id, name: "Northwind Claims Processing" }, include: { risks: true } });
  const policiesWithDoc = await prisma.policy.count({ where: { organizationId: org.id, documentUrl: { not: null } } });

  const demoPassword = process.env.DEMO_USER_PASSWORD;
  if (!demoPassword) throw new Error("DEMO_USER_PASSWORD is not set — see .env.example");
  const loginOk = await login("admin@meridian.org", demoPassword)
    .then((session) => Boolean(session.token))
    .catch(() => false);

  const ctx = { userId: 0, email: "demo-presentation-reset@script.local", role: "ADMIN" as const, organizationId: org.id };
  const verify = await verifyAuditChain(ctx);

  const checks: Array<[string, boolean]> = [
    ["audit verify intact", verify.intact],
    ["Billing Engine DB: 100.00 EXTREME", billing?.risks[0]?.score === 100 && billing?.risks[0]?.band === "EXTREME"],
    ["Northwind Claims Processing: EXTREME", northwind?.risks[0]?.band === "EXTREME"],
    ["exactly 4 policies with documentUrl", policiesWithDoc === 4],
    ["organization.policyLibraryUrl is set", Boolean(org.policyLibraryUrl)],
    ["demo users can log in", loginOk],
  ];

  console.log("\n[demo-reset] checklist:");
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? "✓" : "✗"} ${label}`);
  }
  if (checks.some(([, ok]) => !ok)) {
    throw new Error("One or more presentation checks failed — see the checklist above.");
  }

  console.log(
    '\n[demo-reset] restart the server on 4100 with:\n' +
      '  PORT=4100 FRONTEND_ORIGIN=http://localhost:8080 ' +
      `DATABASE_URL="postgresql://$USER@localhost:5432/${TARGET_DB}?schema=public" npx tsx src/server.ts\n`,
  );
}

export async function main(): Promise<void> {
  const url = assertPresentationDatabase();
  await recreateDatabase(url, TARGET_DB);

  console.log("[demo-reset] running migrations...");
  execSync("npx prisma migrate deploy", { stdio: "inherit" });

  console.log("[demo-reset] seeding Meridian...");
  execSync("npm run db:seed", { stdio: "inherit" });

  await printChecklist();

  const { prisma } = await import("../src/lib/prisma.js");
  await prisma.$disconnect();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(() => console.log("[demo-reset] done"))
    .catch((err) => {
      console.error("[demo-reset] failed:", err);
      process.exitCode = 1;
    });
}
