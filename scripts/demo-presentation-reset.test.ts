import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/** Same fresh-process pattern as scripts/e2e-reset.test.ts: the guard runs before any connection, so a wrong DATABASE_URL never needs a real database. */
function run(databaseUrl: string, nodeEnv?: string): { status: number; output: string } {
  try {
    const output = execFileSync(
      process.execPath,
      ["--import", "tsx", "-e", "await import('./scripts/demo-presentation-reset.ts').then(m => m.main?.())"],
      {
        env: { ...process.env, DATABASE_URL: databaseUrl, ...(nodeEnv !== undefined ? { NODE_ENV: nodeEnv } : {}) },
        encoding: "utf8",
        stdio: "pipe",
      },
    );
    return { status: 0, output };
  } catch (err) {
    const e = err as { status: number; stderr: string };
    return { status: e.status, output: e.stderr };
  }
}

describe("demo:presentation:reset guard", () => {
  it("refuses a database whose name isn't exactly \"medguard_demo\"", () => {
    const { status, output } = run("postgresql://user:pw@localhost:5432/medguard_dev?schema=public");
    expect(status).not.toBe(0);
    expect(output).toMatch(/Refusing to run demo:presentation:reset.*"medguard_dev"/s);
  });

  it("refuses a database name that only contains \"medguard_demo\" as a substring", () => {
    const { status, output } = run("postgresql://user:pw@localhost:5432/medguard_demo_test?schema=public");
    expect(status).not.toBe(0);
    expect(output).toMatch(/Refusing to run demo:presentation:reset.*"medguard_demo_test"/s);
  });

  it("refuses when DATABASE_URL is not set", () => {
    const { status, output } = run("");
    expect(status).not.toBe(0);
    expect(output).toMatch(/DATABASE_URL is not set/);
  });

  it("refuses NODE_ENV=production even against the right database", () => {
    const { status, output } = run("postgresql://user:pw@localhost:5432/medguard_demo?schema=public", "production");
    expect(status).not.toBe(0);
    expect(output).toMatch(/Refusing to run demo:presentation:reset with NODE_ENV=production/);
  });
});
