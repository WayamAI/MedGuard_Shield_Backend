# Drishti Backend — Phases 1–5 Full Report

**Branch:** `demo/ceo-walkthrough` · **PR:** [#5](https://github.com/WayamAI/MedGuard_Shield_Backend/pull/5) (open, not merged)
**Repo:** WayamAI/MedGuard_Shield_Backend
**Status at time of writing:** all CI jobs green on the latest commit (`6c54342`), PR #5 description updated with a reviewer checklist, nothing merged.

This document is a standalone, complete record of all work done across Phases 1–5, written so a new session (or a new reviewer) can pick up the project with zero prior context. It supersedes the need to re-read chat history.

---

## 1. What Drishti is

Drishti is a healthcare risk/compliance backend: Express 5 + Prisma 7 + Zod 4, multi-tenant (organization-scoped), tracking assets, vendors, identities, threats, controls, policies, remediations, access grants, PHI inventory, audit trail, and a deterministic risk-scoring engine, with RBAC (admin/analyst/viewer), MFA, CSV/PDF reporting, notifications, scheduled jobs, and a CSV ingestion API. It started as a working prototype (~65 handlers, basic tests, no OpenAPI spec, no CI, no security review) and was taken through five phases to a tested, documented, CI-verified, frontend-ready state.

---

## 2. Phase-by-phase summary

### Phase 0 — Discovery (pre-dates this report's detail, done earlier in the engagement)
Audited the existing codebase: route inventory, demo-login reconciliation (`admin@wayam.ai` / `analyst@wayam.ai` / `viewer@wayam.ai` tied to the "Meridian Health System" org), gap audit against existing docs, corrected the stale "87 endpoints" claim.

### Phase 1 — Production foundations
- `src/config.ts`: eager Zod validation of all env vars at import time (fail-fast at boot). `JWT_SECRET` required, ≥16 chars; `DATABASE_URL` required; `FRONTEND_ORIGIN` defaulted; `DEMO_USER_PASSWORD` optional. This became a recurring root cause of later CI failures whenever a new step/container didn't pass `JWT_SECRET` — see §5.
- `/healthz`, `/readyz` endpoints.
- Structured logging (pino-style), request IDs, redaction of sensitive fields (`REDACT_PATHS`).
- Graceful shutdown (SIGTERM → stop accepting connections → `prisma.$disconnect()`).
- OpenAPI 3.1 generation via `scripts/generate-openapi.ts`, producing committed `openapi.json`.

### Phase 2 — Functional gaps
Built out: PDF/CSV reporting, PHI inventory aggregation, members lifecycle (invite/accept/role-change/deactivate), MFA (TOTP + recovery codes), sessions, org settings, notifications, scheduled jobs (`src/jobs/` — daily sweep with Postgres advisory lock), CSV exports (shared `toCsv` helper with formula-injection escaping), CSV ingestion API (`ApiKey` model + `/api/ingest/:recordType`), audit hash-chain immutability (DB trigger blocking UPDATE/DELETE on `AuditEvent`, `prevHash`/`hash` columns, `GET /api/audit/verify`).

### Phase 3 — Security review (commit `6bb0c8f` and follow-ups)
- Full OWASP ASVS Level 2 pass, written up in `docs/engineering/SECURITY_REVIEW.md`.
- **Found and fixed a real CSRF vulnerability** (`fb8b1ef`): the access token was being accepted from a cookie, not just the `Authorization` header — meaning every mutating route (not just refresh/logout) was exposed to CSRF, since cookies are sent automatically by the browser. Fixed to Bearer-header-only; refresh token remains an httpOnly cookie with a required CSRF header.
- **Found and fixed a shared-NAT rate-limit bug** (`2f223cd`): the global rate limiter was IP-keyed across the whole authenticated dashboard surface. A hospital behind one outbound IP would have been collectively throttled. Redesigned to key authenticated traffic by user id / API-key id instead of IP.
- Dependency audit: pinned `effect` to a patched version via npm `overrides` to resolve a ReDoS CVE (`4ec7448`), rather than a disruptive Prisma major downgrade.
- `npm audit --omit=dev`: clean.

### Phase 4 — Testing hardening
- CI database/Mailpit auto-provisioning so integration tests don't need Docker locally (`e9d88e6`, `e3656ad`, `23ddbca`).
- **Found and fixed a silent no-op bug** (`6b41d76`): the `main()`-invocation guard (`import.meta.url === ...`) in the seed/OpenAPI-generator scripts never matched on any filesystem path containing a space — so on at least one dev machine, `npm run db:seed` and `npm run openapi:generate` were silently doing nothing (exit 0, no output, no error).
- 100% statement/branch coverage gate on the risk-scoring engine (`3597e00`), plus fast-check property tests (score ∈ [0,100], monotonic, deterministic) (`587ade9`).
- Generated RBAC coverage test over every permission-gated route (`9f6e436`), driven off a route-inventory fixture so new routes can't silently skip coverage.
- Route-inventory and OpenAPI contract-drift tests (`4ff9efb`).
- k6 smoke test: login → summary → list assets → recompute (`fa8ec86`).
- ZAP baseline/active scan wired into CI, with several real bugs found and fixed along the way: the spider's starting URL 404ing on the bare `/api` root (`32e53fa`), the spider ignoring its own `urls` param in favor of `context.urls` (`ac7e364`), a doubled `/api` prefix in the OpenAPI-to-ZAP path translation (`cd614c2`, `dcf846a`), and 9 routes ZAP's OpenAPI importer rejected for missing path-param declarations (`b1602a9`).
- First real CI run surfaced two environment bugs, fixed in `4a5d25a`: `tsconfig.test.json`'s scope, and the ZAP plan.

### Phase 5 — Frontend-blocking gaps, packaging, CI, docs
This was the most recent and largest phase. Full detail in §3.

---

## 3. Phase 5 in detail

**A1 — Response-body contracts for all 97 OpenAPI paths** (commit `2fc7a4c`)
- Wrote a Zod response schema for every one of the 118/121 JSON operations (97 distinct paths; the 3 excluded are binary downloads: `GET /reports/risk-assessment.pdf`, `.csv`, and `GET /import/{entity}/template`, which don't return JSON).
- Shared helpers: `errorEnvelopeSchema`, `pageMetaSchema`, `dataEnvelope<T>()`, `listEnvelope<T>()`.
- Wired every schema into `scripts/generate-openapi.ts` so `openapi.json` describes real response shapes, not just request shapes — this is what the frontend will generate its TypeScript types from.
- Extended the live response-contract test (`tests/integration/openapi-response-contract.test.ts`) from 1 test to **69 tests** across ~17 route families, each hitting a real endpoint and validating the real response against the schema.
- In the process, found and fixed roughly 15 real schema/reality mismatches by reading actual service code (not guessing from naming conventions) — notable ones:
  - Link/unlink routes return different shapes per entity family: assets/controls return a single `riskChanged: RiskSnapshot|null`, but vendors return `riskChanged: RiskSnapshot[]` (an array) — these had been incorrectly modeled as one shared schema.
  - `GET /api/assets/:id` has no `organizationId`, a single `risk` object (not an array), and nested `flows.{outbound,inbound}` (not flat `outboundFlows`/`inboundFlows`).
  - `GET /api/audit/verify` returns `{intact, checked, firstBrokenId}`, not the guessed `{valid, checked}`.
  - Remediation create/update/assign/status all return the shaped view-model (`shape(row)`), not the raw Prisma row.
  - `POST /api/api-keys` returns only `{id, name, secret, createdAt}` — not the full row.

**A2 — Generated tenant-isolation coverage** (commit `6f7989b`, test file `tests/integration/generated-tenant-isolation.test.ts`)
- Built rival-org fixtures for 9 entity types (asset, vendor, identity, threat, control, policy, remediation, access grant, PHI type), kept local to this test file (not the shared fixture) specifically to avoid breaking other test files' exact-count assertions (see §5 for how this went wrong on the first attempt).
- For every entity: asserts a user from org B gets 404 on org A's record (GET and PATCH), asserts list endpoints never leak the rival row, asserts global search returns nothing for the rival's name, and asserts an injected `organizationId` in a POST body is ignored (the created row is always scoped to the caller's real org).
- **Verified the test actually catches a regression**: temporarily removed a `scope(ctx)` call from `getAssetById`, confirmed the isolation test failed with the exact expected message, then reverted.

**A3 — ZAP real-id depth** (commit `6f7989b`, `security/zap/automation-plan.yaml`, `.github/workflows/ci.yml`)
- Added a `requestor` job to the ZAP automation plan that hits 9 ID-scoped endpoints using real resource ids fetched live after seeding, instead of leaving ID-scoped routes to ZAP's own placeholder defaults (which mostly just 404 before reaching any real logic).
- CI step fetches each id via `id_of()` (a small shell helper hitting the list endpoint and extracting `.data[0].id`), exports 9 `DRISHTI_*_ID` env vars, and `envsubst`s them into the plan before the scan runs.
- Confirmed via CI log: "Automation plan succeeded!" with all 9 requestor requests succeeding.
- Documented honestly in `SECURITY_REVIEW.md`: the aggregate 2xx/4xx ratio barely shifts, because 9 real-id requests are diluted by 228 total crawled URLs from ZAP's own spider. Current findings: 2, both Informational, no Low/Medium/High.

**A4 — CI action version bump**
- `actions/upload-artifact@v4` → `@v5` (the only Node-20-flagged action; `checkout@v5`/`setup-node@v5` were already current).

**B — Frontend handoff doc** (`docs/engineering/FRONTEND_HANDOFF.md`, commit `6317adc`)
Single source of truth for the frontend team:
- Auth contract: login shapes, MFA two-call challenge flow, access token returned in body / sent only as `Authorization: Bearer` (never a cookie), refresh flow (httpOnly refresh cookie + exact CSRF header name), logout, session-expiry behavior, refresh-reuse revocation.
- Error envelope, pagination meta, 401/403/404/429 handling table.
- Rate limits per route class + the explicit polling-budget math (30s interval × 6 queries/tick × 30 cycles/15min = 180 steady-state floor, 600 ceiling ≈ 3x headroom).
- Every endpoint grouped by screen, pointing to `openapi.json`.
- Demo accounts table + which seed/reset command loads which org.
- How to run the backend locally without Docker for frontend E2E: exact commands/ports/env vars/Mailpit URL, plus the new `npm run db:e2e:reset` fast deterministic reset (resets Meridian test data in ~1.5s, refuses on any database whose name doesn't contain "test").

**C — Packaging and CI** (commits `6317adc`, `d2e7465`, `4f9735c`)
- `scripts/setup.ts` / `npm run setup`: creates the target Postgres database if missing, runs `prisma migrate deploy`, runs the seed — the full no-Docker local bring-up in one command.
- `scripts/e2e-reset.ts` / `npm run db:e2e:reset`: fast, deterministic Meridian-data reset for frontend E2E; refuses outside a database whose name contains "test".
- New `docker` CI job: builds the production image (`--target runner`), builds a separate `build`-stage image (which still has the Prisma CLI) to run `migrate deploy` and seed, runs the runtime image, smoke-tests `/healthz`, `/readyz`, and a real authenticated request (login → `GET /api/auth/me`).
- New "OpenAPI freshness" CI step: regenerates `openapi.json` and fails the build if it differs from the committed version (catches someone editing a route's Zod schema without regenerating the spec).
- `docker-compose.yml` confirmed still valid and kept for people who do have Docker, documented as optional rather than required.
- Full CI pipeline order: lint → typecheck (both tsconfigs) → test (all 3 vitest configs) → coverage gates → OpenAPI freshness → image build+smoke → ZAP. Any red step fails the pipeline.

**D — Docs** (commits `d2e7465`, `6c54342`)
- `README.md` fully rewritten: what Drishti is, architecture, both setup paths (Docker and no-Docker), every env var, every npm script, test/demo commands. Removed several stale/incorrect claims (see §5).
- `docs/engineering/GAP_AUDIT.md` corrected: every Phase-0 "missing/partial" row struck through and marked "Built" with a pointer to the implementing code; added an honest "Still not built" section (live EHR/cloud connectors, Testcontainers, 4 sub-90%-coverage service files, multi-region/HA) and a new FAQ section.
- `docs/engineering/RUNBOOK.md` (new): deploy steps (including how this branch would deploy to the existing live Neon/Render/Vercel setup — documented, **not executed**), backup/restore (the pg_dump → drop → restore cycle was **actually run once** against a local throwaway database on 2026-11-25 and the result recorded), secret rotation (JWT_SECRET blast radius, API-key revoke-then-reissue), audit-chain integrity check instructions.
- `.env.example` updated with previously-undocumented vars (`MAILPIT_URL`, `MERIDIAN_TEST_DATABASE_URL`, bootstrap-seed vars).
- `docs/engineering/VERIFICATION.md` appended with the full Phase 5 evidence trail (every fix, every CI run id, final coverage numbers).
- PR #5 description rewritten with a Phases 1–5 summary, risk list, and an explicit reviewer checklist (see §7).

---

## 4. Final numbers (as of commit `6c54342`)

| Metric | Value |
|---|---|
| Total tests | 1248 / 1248 passing, 3 consecutive clean local runs |
| Local run durations | 72.64s / 73.46s / 76.78s |
| Overall coverage | 92.76% |
| `src/services` group coverage | 94.28% |
| Risk-scoring engine coverage | 100% statements / 100% branches |
| OpenAPI response-contract coverage | 118/121 JSON operations (97/97 paths); 3 binary-download routes excluded |
| Tenant-isolation coverage | 9/9 ID-scoped entity families, GET+PATCH+list-leak+search-leak+body-orgId-injection, regression-verified |
| ZAP findings | 2, both Informational; 0 Low/Medium/High |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Below-90%-coverage services (individually) | `controlService.ts` 69%, `memberService.ts` 67%, `identityService.ts` 67%, `dataFlowService.ts` 81% (group average still clears 90%) |
| Latest CI run | [45581171397](https://github.com/WayamAI/MedGuard_Shield_Backend/actions/runs/45581171397) — all 3 jobs green |

---

## 5. Real bugs found and fixed along the way

These were genuine pre-existing defects caught during this work, not just gaps:

1. **CSRF via cookie-accepted access tokens** (Phase 3, `fb8b1ef`) — the single most serious finding. Every mutating route was exposed, not just refresh/logout. Fixed to Bearer-header-only.
2. **Shared-NAT rate-limit bug** (Phase 3, `2f223cd`) — IP-keyed global limiter would have collectively throttled an entire hospital behind one outbound IP. Redesigned to key by user/API-key for authenticated traffic.
3. **Silent no-op script bug** (Phase 4, `6b41d76`) — the ESM `main()`-invocation guard never matched a path containing a space, so `npm run db:seed` and `npm run openapi:generate` did nothing on at least one dev machine, with no error.
4. **ZAP spider misconfiguration** (Phase 4, three separate fixes) — wrong starting URL, ignored `urls` param, doubled `/api` prefix — meant the active scan had near-zero real coverage until fixed.
5. **~15 response-schema/reality mismatches** (Phase 5, A1) — not bugs in the running system, but would have become real bugs the moment the frontend trusted the (then-wrong) generated types. Caught before any frontend code was written against them.
6. **Two CI env-var gaps** (Phase 5) — the new `docker` job's seed step and the new "OpenAPI freshness" step both initially failed because `src/config.ts`'s eager `JWT_SECRET` validation wasn't satisfied by their narrower `env:` blocks. Fixed by adding scoped `JWT_SECRET`/`FRONTEND_ORIGIN` to each step.
7. **Tenant-isolation fixture collision** (Phase 5, A2, caught before it shipped) — initially added the 5 new rival-org rows to the *shared* test fixture (`tests/helpers.ts`), which broke two unrelated test files (`policies.test.ts` on a unique-constraint collision, `tenancy.test.ts` on an exact-count assertion). Reverted and moved the new fixture rows into the new test file's own setup instead.

---

## 6. Known, accepted exceptions (not blockers, but worth knowing)

- `effect`'s ReDoS CVE is resolved via an npm `overrides` pin rather than a Prisma major downgrade — documented, not just silently patched.
- A pg `client.query()` deprecation warning is an upstream artifact of vitest's per-file module isolation — investigated, confirmed harmless, documented rather than suppressed.
- Four service files remain individually below 90% line coverage (listed in §4) even though the `src/services` group average clears 90%.
- ZAP's real-id coverage only reaches 9 seeded routes; the bulk of its crawl (228 URLs) still hits un-seeded placeholder ids. Widening further would need seeding every list route's pagination or a dedicated real-id-only scan pass.
- Three root-level legacy docs (`API_REFERENCE.md`, `FRONTEND_API_CONTRACT.md`, `DRISHTI_BACKEND_FINAL_REPORT.md`) were explicitly marked historical in the README rather than individually corrected — `openapi.json`, `docs/engineering/ROUTE_INVENTORY.md`, and `docs/engineering/FRONTEND_HANDOFF.md` are the live sources of truth going forward.
- This branch was never deployed anywhere. `RUNBOOK.md` documents how it *would* be deployed to the existing live Neon/Render/Vercel setup, but nothing was actually deployed.

---

## 7. PR #5 reviewer checklist (as posted on GitHub)

- [ ] Read `docs/engineering/SECURITY_REVIEW.md` and `docs/engineering/VERIFICATION.md` (full evidence trail, phase by phase)
- [ ] Confirm `docs/engineering/FRONTEND_HANDOFF.md` is what you'd hand a frontend engineer cold
- [ ] Review `security/zap/automation-plan.yaml` and the ZAP findings; decide if the current scan-coverage limit is acceptable for now
- [ ] Decide whether the four sub-90%-coverage service files need closing before/after merge
- [ ] Confirm comfort with the `effect` override and the pg deprecation-warning exception
- [ ] Confirm CI is green on the PR before merging — do not merge on a red run

**PR #5 has not been merged** — this remains a standing instruction from the user and should not be done without an explicit new instruction.

---

## 8. Where to look next (if resuming work)

- Full commit history: `git log --oneline` on `demo/ceo-walkthrough` (26 commits, Phase 1 through Phase 5, in order — see list below).
- Live CI: `gh pr checks 5` / `gh run list --branch demo/ceo-walkthrough`.
- Source-of-truth docs: `openapi.json`, `docs/engineering/ROUTE_INVENTORY.md`, `docs/engineering/FRONTEND_HANDOFF.md`, `docs/engineering/SECURITY_REVIEW.md`, `docs/engineering/RUNBOOK.md`, `docs/engineering/GAP_AUDIT.md`, `docs/engineering/VERIFICATION.md`.

### Full commit list (oldest → newest)

```
5fe9991 feat: production-hardening Phases 1-2, then fix audit-trigger/demo-reset gaps a reviewer caught
6bb0c8f feat(security): Phase 3 ASVS L2 review, fixes, and housekeeping
b487b87 fix(ci): provision the demo and meridian test databases npm test now needs
3597e00 test(coverage): add a 100% statement/branch gate on the risk-scoring engine
4ff9efb test: add route-inventory and OpenAPI contract drift tests
fa8ec86 perf(k6): add a login->summary->list->recompute smoke test
fb8b1ef fix(security): stop accepting the access token from a cookie — CSRF fix
2f223cd fix(rate-limits): key authenticated routes by user/API-key, not shared IP
4403c0f fix(test): stop the login limiter's test default from cross-contaminating files
4ec7448 fix(deps): force effect to a patched version via npm overrides
587ade9 test: fast-check property tests on risk scoring; close policy-service coverage gap; set coverage gates
6b41d76 fix(seed): the main()-invocation guard never matched on a path with spaces
e9d88e6 feat(test): auto-create test databases, fail loudly if Postgres is down
e3656ad feat(test): auto-start Mailpit, replacing the docker-compose dependency
23ddbca fix(test): poll before spawning, fix async ENOENT handling in Mailpit auto-start
d79da01 feat(security): ZAP CI scan, fail-loud port collision, k6 reads .env
9f6e436 test: generated RBAC coverage over every permission-gated route
4a5d25a fix(ci): first real CI run surfaced two bugs — tsconfig.test.json and the ZAP plan
b1602a9 fix(openapi): declare path params for 9 routes ZAP's openapi import rejected
cd614c2 fix(zap): targetUrl duplicated the /api prefix already in openapi.json's paths
dcf846a fix(openapi): the real root cause of the doubled /api prefix
32e53fa fix(zap): spider's starting URL was the bare /api root, which 404s
ac7e364 fix(zap): the spider job's own url param was ignored — context.urls is what mattered
58cca69 docs: record Phase 4 completion, ZAP findings, and CI's first real run
2fc7a4c feat(openapi): response schemas for all 97 paths, extended live contract test
6f7989b test(security): generated tenant-isolation coverage; ZAP real-id depth; CI action bump
6317adc docs(frontend): FRONTEND_HANDOFF.md; scripts/setup.ts and db:e2e:reset
d2e7465 docs+ci(C/D): RUNBOOK.md, corrected README/GAP_AUDIT, Docker CI job, OpenAPI freshness check
4f9735c fix(ci): two first-run bugs — missing JWT_SECRET in the docker job's seed step, missing env in the openapi-freshness step
6c54342 docs: record Phase 5 completion — A1-A4, B, C, D, final CI/local verification
```
