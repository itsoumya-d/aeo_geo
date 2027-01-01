# GOATAEO · AI Visibility Engine

A React and TypeScript application for website audits, AI-assisted content analysis, and report review. The repository is named `aeo_geo`; some source files and documentation retain the earlier name **Cognition AI**.

The project explores **Answer Engine Optimization (AEO)** and **Generative Engine Optimization (GEO)**. Its scores and recommendations are application-generated assessments, not independently measured search rankings or guarantees of visibility.

[Source](https://github.com/itsoumya-d/aeo_geo) · [CI](https://github.com/itsoumya-d/aeo_geo/actions/workflows/ci.yml) · [Change history](https://github.com/itsoumya-d/aeo_geo/commits/main/) · [Open pull requests](https://github.com/itsoumya-d/aeo_geo/pulls)

## What the application does

- **Audit workflow:** Discover pages, collect website content, show per-page progress and failures, apply bounded retries, and move completed audits into a results dashboard.
- **Report review:** Display overall assessments, page-level findings, platform-labeled estimates, recommendations, and content-rewrite comparisons.
- **Saved work:** Store audit records and reports through Supabase, with authentication, organization and workspace support.
- **Report layouts:** Build ordered report sections and save organization templates through the signed-in report builder.
- **Supporting integrations:** Include Supabase Edge Functions for scheduling, team invitations, API access, webhooks, and Paddle billing. These integrations require their own configuration and end-to-end verification.

### How to interpret the AI results

The active frontend calls `/api/ai-audit`, which uses Gemini. Its default model is `gemini-2.5-flash`, with a server-side `GEMINI_CHAT_MODEL` override.

Platform labels such as ChatGPT, Claude, and Perplexity identify the platforms being modeled. In this route, visibility checks ask Gemini to **simulate** how a selected platform might respond. Scores also use application heuristics and fallback values. They do not establish that independent queries were sent to those platforms or that a live citation was verified.

Separate provider integrations exist under `supabase/functions/`. Their presence in the repository does not mean that the current browser workflow uses every integration.

## Code worth exploring

- [Audit progress and recovery](./pages/AnalysisPage.tsx): discovery, crawling, bounded retries, progress updates, and error states.
- [Results routing](./pages/ResultsPage.tsx): completed report loading and redirection of unfinished audits to the analysis flow.
- [Client state](./stores/auditStore.ts): audit state managed with Zustand.
- [AI request service](./services/geminiService.ts): server requests, timeouts, and retry handling.
- [AI API implementation](./api/ai-audit.ts): Gemini calls, report construction, simulations, and content comparisons.
- [Crawl API implementation](./api/crawl-site.ts): sitemap/link discovery and content retrieval through Jina Reader.
- [Report builder](./components/reports/ReportBuilder.tsx): section ordering and template persistence.

## Architecture

| Area | Implementation |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, React Router |
| Styling and interaction | Tailwind CSS, Framer Motion, Lucide, dnd-kit |
| Client state and charts | Zustand, Recharts |
| Browser-facing API | Vercel-style handlers in `api/` |
| Data and authentication | Supabase Auth and PostgreSQL |
| Additional backend workflows | Supabase Edge Functions and SQL migrations |
| Current billing integration | Paddle; legacy Stripe-named fields and code remain |
| Tests | Vitest, Testing Library, and Playwright |

The browser audit path is:

1. Create or load an audit through Supabase.
2. Discover and crawl pages through server routes.
3. Request Gemini-assisted analysis.
4. Persist the report and open the results dashboard.

## Cross-Repo RAG Evaluation Bridge

The public crawl and audit contracts in `aeo_geo` integrate directly with [`entity-embed-eval`](https://github.com/itsoumya-d/entity-embed-eval) via `integrations/aeo_geo/adapter.py` ([PR #19](https://github.com/itsoumya-d/entity-embed-eval/pull/19)), running end-to-end with `python3 integrations/aeo_geo/example.py`.

## Cross-Repo Runbook Gate Bridge

The public `POST /api/crawl-site` contract in `aeo_geo` also feeds [`database-operations-sentinel`](https://github.com/itsoumya-d/database-operations-sentinel) via `integrations/aeo_geo/adapter.py` ([PR #39](https://github.com/itsoumya-d/database-operations-sentinel/pull/39)), gating crawled runbooks for tenant isolation, prompt-injection safety, and relevance ranking.
Run end-to-end from a clean clone: `python3 integrations/aeo_geo/example.py` (exit `0` when SLA holds).

## Report Rendering Targets (React + Flutter + Angular)

One core report model (`CountryComplianceReport` from `services/countryComplianceService.ts`), one renderer interface per UI framework under `targets/` — add a framework by implementing `ComplianceReportRenderer` beside the existing targets, never by touching the model or the other targets:

| Capability | React (`targets/react-report-renderer.ts`) | Flutter (`targets/flutter-report-renderer.ts`) | Angular (`targets/angular-report-renderer.ts`) |
|---|---|---|---|
| Title + domain | ✓ | ✓ | ✓ |
| Findings list | ✓ | ✓ | ✓ |
| Passed/failed summary | ✓ | ✓ | ✓ |
| External source links | ✓ (`<a href>`) | — (plain text) | ✓ (`<a href>`) |
| Interactive charts | — | — | — |

```typescript
import { getReportRenderer } from './targets/index';

const dart = getReportRenderer('flutter').render(report);   // Dart StatelessWidget source
const jsx = getReportRenderer('react').render(report);       // JSX snippet for React
const ng = getReportRenderer('angular').render(report);      // Standalone @Component snippet for Angular
```

Measured conformance (`npx vitest run services/report-renderer-conformance.test.ts`): `2/3` UI frameworks (`5` tests) before -> **`3/3` UI frameworks (`6` tests, including Angular `{{ }}` template interpolation escaping)** passing after.

### Limits
- All three targets emit static component/template strings (JSX / Dart / Angular standalone `@Component`); interactive charts and animations are declared unsupported in every target's capability table.
- Generated Dart and Angular snippets are verified by conformance tests on output structure and escaping, not compiled inside separate Flutter/Angular workspaces in CI.
- Source URLs and untrusted finding summaries are escaped per target language (HTML entities for React, backslash escapes for Dart strings, HTML + `{{`/`}}` entity escapes for Angular).

## Workflow Scheme Migration & Issue Hierarchy Engine

Analyzes and verifies workflow configurations, issue type hierarchies, permission schemes, and state machine transition graphs during platform migrations from on-premise Data Center to Cloud.

### Validate Workflow Configuration

```typescript
import { validateWorkflowScheme } from "./services/workflowMigrationService";

const report = validateWorkflowScheme({
  schemeId: "WF-ENG-CLOUD",
  name: "Standard Issue Workflow",
  initialStatus: "OPEN",
  statuses: ["OPEN", "IN_PROGRESS", "REVIEW", "DONE"],
  issueTypeHierarchy: [
    { id: "subtask", name: "Sub-task", level: 0 },
    { id: "story", name: "Story", level: 1 },
    { id: "epic", name: "Epic", level: 2 },
  ],
  transitions: [
    { id: "t1", name: "Start Work", fromStatus: "OPEN", toStatus: "IN_PROGRESS" },
    { id: "t2", name: "Review", fromStatus: "IN_PROGRESS", toStatus: "REVIEW" },
    { id: "t3", name: "Complete", fromStatus: "REVIEW", toStatus: "DONE" },
  ],
  permissionScheme: {
    schemeId: "PERM-01",
    grants: [{ permission: "ADMINISTER_PROJECTS", grantedTo: "project-admins" }],
  },
});

console.log(`Cutover Readiness: ${report.readinessScore}% (${report.status})`);
```

### Operational Limits

- Verifies state transition graphs, reachability, and permission grants; does not directly execute live REST API mutations against Jira Cloud.
- Custom Groovy script validators require manual translation into native Cloud Automation expressions.

## Cross-Department Workflow Record Reconciliation

Reconciles source and target integration records across Quality, Operations, Engineering, Finance, HR, and Supply Chain workflows in `services/workflowRecordReconcile.ts`, surfacing duplicate IDs, missing/extra records, required-field gaps, invalid departments or ISO timestamps, non-finite numeric values, and field drift within configurable tolerance.

```typescript
import { reconcileWorkflowRecords } from "./services/workflowRecordReconcile";

const report = reconcileWorkflowRecords(sourceRecords, targetRecords, {
  requiredFields: ["status", "owner"],
  compareFields: ["status", "owner", "amount"],
  allowedDepartments: ["quality", "operations", "engineering", "finance", "hr", "supply_chain"],
  numericTolerance: 0.01,
  caseInsensitiveIds: true,
  normalizeStrings: true,
});
```

Measured fixed 12-case eval (`npx vitest run services/workflowRecordReconcile.test.ts`): `2/12` caught (naive ID-only diff) -> **`12/12`** caught (`7/7` tests passing, zero new dependencies, zero network calls).

### Limits
- Evaluates flat scalar `fields` maps and ISO date-prefixed timestamps; nested object diffing, currency conversion, and automated write-back repair are not covered yet.
- Upstream source/target fetching is injected through `reconcileFromSources` loader functions so callers own auth, pagination, and timeouts.

## Run the frontend locally

Use **Node.js 22**, matching the checked-in CI workflow, and npm.

```bash
git clone https://github.com/itsoumya-d/aeo_geo.git
cd aeo_geo
npm ci --ignore-scripts
cp .env.example .env.local
npm run dev
```

The Vite development server uses `http://localhost:5173`.

For authentication and persisted data, configure your own Supabase project:

```dotenv
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-anon-key
```

Use [`.env.example`](./.env.example) for optional Paddle, analytics, and monitoring variables. Authentication is unavailable without a working Supabase configuration.

**Local runtime boundary:** `npm run dev` starts Vite. The checked-in Vite configuration does not run the server handlers in `api/` or proxy them to a backend. A frontend-only run does not provide a working live audit or organization-bootstrap API. Those routes need a compatible server runtime or deployment.

## Backend and deployment configuration

The repository is configured for a Vite frontend and server routes on Vercel, with Supabase for authentication, persistence, and additional backend functions.

In addition to the public Supabase variables, the active Vercel API routes read these **server-only** variables:

- `GEMINI_API_KEY` for AI analysis. `GOOGLE_API_KEY` is an alternate key variable supported by the handler.
- `GEMINI_CHAT_MODEL` as an optional model override.
- `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` for organization bootstrap.

Never give privileged keys a `VITE_` prefix: Vite-prefixed values can be exposed to the browser. Use your own configuration and keep secrets out of source control.

For Supabase-backed workflows, apply and review the repository's [migrations](./supabase/migrations), configure function-specific secrets, and deploy the functions needed by your intended features. Current billing uses Paddle configuration and `paddle-webhook`; the old Stripe-based setup in earlier project documentation should not be treated as the current billing path.

[DEPLOYMENT.md](./DEPLOYMENT.md) and [vercel.json](./vercel.json) provide the broader deployment configuration. The server-route variables listed above are required in the server runtime as well; configuring only Supabase function secrets does not configure Vercel API routes.

A successful static build does not verify authentication, provider access, crawling, billing, or database policies. Validate those flows against the target deployment before relying on them.

## Country Compliance Packs

Jurisdiction-specific digital compliance rules are stored as data under `packs/<country>/rules.json` and locked to their official statutory/regulator URLs in [`sources.lock.json`](./sources.lock.json) (`rules as of 2026-12-07`). The country is always explicitly selected via `country` (`"us"` default; unknown codes throw `UnsupportedCountryError`).

Not legal or tax advice - check the official source.

| Country | Code | Pack File | Official Authorities Read | Rules As Of |
| --- | --- | --- | --- | --- |
| United States | `us` (default) | [`packs/us/rules.json`](./packs/us/rules.json) | California DOJ Office of the Attorney General (CCPA) | 2026-12-01 |
| Germany | `de` | [`packs/de/rules.json`](./packs/de/rules.json) | Federal Ministry of Justice (`gesetze-im-internet.de`: DDG § 5, TDDDG § 25, BDSG § 38) | 2026-12-01 |
| Netherlands | `nl` | [`packs/nl/rules.json`](./packs/nl/rules.json) | Ondernemersplein / RVO (`3:15d BW` / KvK / btw-id) & Autoriteit Persoonsgegevens (Cookies Art. 11.7a Tw, Datalek 72h SLA) | 2026-12-02 |
| Singapore | `sg` | [`packs/sg/rules.json`](./packs/sg/rules.json) | PDPC (Accountability/DPO & 3-Day Breach Notification) & IRAS (GST-inclusive website pricing) | 2026-12-04 |
| United Kingdom | `gb` | [`packs/gb/rules.json`](./packs/gb/rules.json) | GOV.UK (Limited Company Website Disclosures) & ICO (PECR Reg 6 Cookies, UK GDPR 72h Breach Reporting) | 2026-12-05 |
| India | `in` | [`packs/in/rules.json`](./packs/in/rules.json) | MeitY Gazette (DPDP Rules 2025 Rules 3, 6 & 7) & CERT-In (Sec 70B 6h Incident SLA & 180d ICT Logs) | 2026-12-07 |

### Evaluate Website Governance by Country

```typescript
import { evaluateCountryCompliance } from "./services/countryComplianceService";

const report = evaluateCountryCompliance(
  {
    domain: "shop.example.de",
    isCommercialDigitalService: true,
    isLegalEntity: true,
    impressum: {
      legalName: "Beispiel GmbH",
      streetAddress: "Friedrichstrasse 10, 10117 Berlin",
      email: "kontakt@example.de",
      legalForm: "GmbH",
      authorizedRepresentative: "Max Mustermann",
    },
    cookies: {
      usesNonEssentialTracking: true,
      hasPriorGdprConsent: true,
    },
    dataProtection: {
      automatedProcessingStaffCount: 19,
      hasDesignatedDpo: false,
    },
  },
  "de",
);

console.log(`DE Compliance: ${report.compliant} (${report.passedCount}/${report.findings.length})`);
```

### Not covered yet

- German **Medienstaatsvertrag (§ 18 MStV)** editorial responsibility disclosures and state-level press law rules.
- German **Barrierefreiheitsstärkungsgesetz (BFSG)** WCAG/EN 301 549 accessibility enforcement thresholds.
- Country-specific EU GDPR supervisory fine matrices across individual German federal states (Landesdatenschutzbeauftragte).
- Dutch 14-day consumer cooling-off period (*wettelijke bedenktijd*), pricing rules, and online platform seller verification duties (ACM / EU DSA).
- Singapore ACRA business registration / UEN corporate website display exceptions and F&B service-charge GST-exclusive price exceptions (IRAS).
- Singapore PDPA DNC Registry marketing consent checks and sector-specific MAS Technology Risk Management (TRM) obligations.
- UK **Online Safety Act 2023** Ofcom illegal content/children risk-assessment duties, **DMCC Act 2024** subscription contract reminders, and ICO **International Data Transfer Agreement (IDTA)** schedules.
- India **Consumer Protection (E-Commerce) Rules 2020** grievance redressal turnaround schedules and **IT Rules 2021** Significant Social Media Intermediary (SSMI) traceability checks (measured via `npx vitest run services/countryComplianceService.test.ts`: India worked cases `0 / 4` before -> `4 / 4` after; full suite `21 / 21`).

## Testing and verification

```bash
# TypeScript check; the "lint" script is tsc --noEmit
npm run lint

# Unit and component tests
npm test -- --run

# Frontend production build
npm run build

# Browser tests, after installing the required Playwright browsers
npm run test:e2e
```

The [CI workflow](./.github/workflows/ci.yml) installs dependencies, checks TypeScript, runs Vitest, and builds the frontend on Node.js 22. The [main-branch run for 2941ced](https://github.com/itsoumya-d/aeo_geo/actions/runs/34338373525) passed on **9 September 2026**.

Playwright suites are present, but the main CI workflow does not run them. Their configuration includes a test authentication bypass, so browser test results should not be read as evidence of real authentication, production authorization, or live third-party services.

## How it stays current

Regulatory URLs in [`sources.lock.json`](./sources.lock.json) (`13` official URLs across `us`, `de`, `nl`, `sg`, and `gb`) are monitored daily by [`.github/workflows/watch.yml`](./.github/workflows/watch.yml) using [`scripts/watch.py`](./scripts/watch.py):

- **Daily & manual trigger:** Runs on `schedule` (`15 6 * * *` UTC) and `workflow_dispatch`.
- **Resilient diffing:** Strips HTML chrome, normalizes whitespace, hashes visible lines with SHA-256 into [`watch/latest.json`](./watch/latest.json), and writes a dated snapshot under `watch/<country>/<YYYY-MM-DD>.json` only when content actually changes. Network timeouts or upstream HTTP errors are isolated per URL, recorded with `status: "error"` while preserving the prior hash, and the command always exits `0` (`12/13` live sources baseline-checked on `2026-12-06`; `1` timeout isolated cleanly without aborting).
- **Human-in-the-loop updates:** The workflow commits snapshot updates and opens a review issue (`Source changed: ...`) when `watch/` diffs exist — it never rewrites `packs/*/rules.json` automatically.
- **Runtime staleness signal & limit:** `evaluateCountryCompliance(input, country, { timeZone })` reads the configured or host timezone and populates `staleSourceWarnings` whenever any watched official source changed after the pack rule's `checked_on`. Browser builds read checked-in `watch/latest.json` snapshots rather than scraping external regulator sites at runtime.
- **Offline verification:** Run `python3 -m unittest scripts/test_watch.py` (`4` fixture/failure tests) and `npx vitest run services/watchFreshness.test.ts` (`3` tests covering runtime stale warnings and CLI fixture runs).

## Work under review

As checked on **10 October 2026**, these changes are open pull requests and are **not part of main**:

- [Report-template portability and credential-free demo, PR #3](https://github.com/itsoumya-d/aeo_geo/pull/3): JSON layout import/export, an isolated demo, and dedicated browser coverage. See the PR branch's README for its commands; they are not available on main.
- [Crawl-request validation, PR #4](https://github.com/itsoumya-d/aeo_geo/pull/4): request validation before upstream dispatch.
- [Broader platform implementation, PR #1](https://github.com/itsoumya-d/aeo_geo/pull/1): additional features and interface changes on a separate branch.

## Project history and attribution

Repository owner: [Soumya Debnath / itsoumya-d](https://github.com/itsoumya-d).

The project history includes multiple contributors and AI-assisted development tools. The [commit history](https://github.com/itsoumya-d/aeo_geo/commits/main/) and linked pull requests record individual changes; repository ownership is not a claim of sole authorship.

Google Gemini is an external AI service used by the application. Provider and development-tool names describe dependencies, modeled platforms, or tooling; they should not be interpreted as project authorship or endorsement.

## Agent Workflow Runtime & Escalation Gate

`executeAgentWorkflow` (`services/agentWorkflowRuntime.ts`) routes deterministic and model-driven steps using shared `withRetry` backoff (`services/retryHelper.ts`), compacts context windows within explicit char budgets (`compactContextWindow`), validates strict JSON structured outputs, and escalates low-confidence (`< 0.75`), high-impact unapproved, or failing steps to `ESCALATED_HUMAN_REVIEW`.

```typescript
import { executeAgentWorkflow } from './services/agentWorkflowRuntime';
const res = await executeAgentWorkflow({ workflowId: 'wf-1', contextEntries: [{ role: 'user', text: 'Audit example.com' }], steps: [{ stepId: 'classify', kind: 'model', highImpact: false, input: {} }] }, handlers);
console.log(res.state, res.completedSteps, res.escalatedSteps);
```

Measured via `npx vitest run services/agentWorkflowRuntime.test.ts`: unguarded execution scores **6/12 (0.50)** vs governed `evaluateAgentWorkflowSuite` scoring **12/12 (1.00)** across `6/6` passing tests. Limits: validates structured outputs and injected async tool callbacks offline rather than driving live SaaS webhooks or browser queues directly.

## Schema Migration Rollout & Rollback Guard

After this, developers can validate PostgreSQL migration version ordering, lock-heavy DDL (`CREATE INDEX` without `CONCURRENTLY`, `ALTER COLUMN ... SET NOT NULL`), destructive operations, and reversible rollback plans across `supabase/migrations/` with `analyzeMigrationPlan` (`services/schemaMigrationGuard.ts`) before merging.

```typescript
import { analyzeMigrationPlan } from './services/schemaMigrationGuard';

const report = analyzeMigrationPlan([
  {
    filename: '032_add_audit_tag_index.sql',
    upSql: 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_audits_tag ON public.audits (tag);',
    downSql: 'DROP INDEX IF EXISTS idx_audits_tag;',
  },
]);

console.log(report.safeToApply, report.riskScore, report.rollbackPlan);
```

Measured via `npx vitest run services/schemaMigrationGuard.test.ts`: unsafe-migration detection recall goes from **0/6 (0.00)** before to **6/6 (1.00)** across 6/6 tests; scanning all 32 checked-in `supabase/migrations/*.sql` files surfaces `1` duplicate version collision (`009_sentinel_cron.sql` colliding with `009_credit_functions.sql`), `25` non-concurrent index builds, `2` `SET NOT NULL` table locks, and `32` missing explicit down scripts. Limits: performs static regex SQL analysis offline rather than executing `EXPLAIN` or transactional dry-runs against a live PostgreSQL instance, and multi-statement PL/pgSQL bodies require explicit `downSql` scripts.

## Report Verify-and-Repair Loop

After this, engineers and CI pipelines can score any `Report` against [`rubric.json`](./rubric.json) (`0–100`, passing threshold `80`), repair strictly mechanical faults (range clamping, missing array containers, duplicate/whitespace trimming, lowercase enums, and parseable ISO dates) across at most `3` JSONL-ledgered rounds, and escalate non-mechanical gaps via `verifyReport` and `repairReportLoop` ([`services/reportVerifyRepair.ts`](./services/reportVerifyRepair.ts)).

### Rubric (`rubric.json`)

| Check ID | Weight | Threshold | Repairable | Scope |
| --- | --- | --- | --- | --- |
| `score_bounds` | `20` | `100` | Yes (mechanical) | `overallScore`, `brandConsistencyScore`, `technicalHealth`, `platformScores[*].score`, `quoteLikelihood` finite in `0..100` |
| `required_containers` | `15` | `100` | Yes (mechanical) | Required arrays initialized; `topicalDominance`, `keywords`, `seoAudit` lists trimmed and deduplicated |
| `enum_and_format` | `10` | `100` | Yes (mechanical) | Recommendation `impact`/`effort`/`status` uppercase literals, trimmed page URLs, valid ISO-8601 `createdAt` |
| `platform_coverage` | `25` | `1` | No (human review) | At least one `platformScores` entry with non-empty `reasoning` |
| `page_findings_present` | `15` | `1` | No (human review) | At least one audited page with valid HTTP(S) URL and non-empty `aiUnderstanding` |
| `narrative_consistency` | `15` | `1` | No (human review) | Non-empty `consistencyAnalysis` and at least one `seoAudit` finding |

### Measured before / after example

Measured across [`eval/verify_repair_cases.json`](./eval/verify_repair_cases.json) via `npx vitest run services/reportVerifyRepair.test.ts`: passing reports rise from **3/10 (30.0%)** before repair to **7/10 (70.0%)** after `repairReportLoop` (`6/6` tests passing, `10/10` expected outcomes matched). On `mech-out-of-range-scores` (`overallScore: 142`, `brandConsistencyScore: -12`, `keywords: null`, lowercase `"high"` enum):

- **Before (`verifyReport`):** `score = 55 / 100` (`passed: false`; failed `score_bounds`, `required_containers`, `enum_and_format`)
- **After (`repairReportLoop`, 1 round):** `score = 100 / 100` (`passed: true`, `stoppedReason: "passed"`), emitting one JSONL ledger entry:

```json
{"round":1,"timestamp":"2026-12-21T06:00:00.000Z","scoreBefore":55,"scoreAfter":100,"passed":true,"appliedFixes":["normalized string list topicalDominance","initialized keywords = []","normalized string list seoAudit.implemented","clamped overallScore 142 -> 100","clamped brandConsistencyScore -12 -> 0","clamped seoAudit.technicalHealth 108 -> 100","clamped platformScores[0].score 115 -> 100","trimmed pages[0].url","clamped pages[0].quoteLikelihood -5 -> 0","normalized pages[0].recommendations[0].impact","normalized pages[0].recommendations[0].effort","normalized pages[0].recommendations[0].status"],"humanReviewItems":[]}
```

Limits: repairs only structural, formatting, and bounds violations offline; missing AI platform scores, missing page URLs, and blank `consistencyAnalysis` narratives are left untouched in `humanReviewItems`.

## Customer Engagement Signal Validator & Scorer (`services/engagementSignalService.ts`)

After this, engineers can validate unit-tagged customer engagement telemetry and score retention/expansion risk deterministically with `npx vitest run services/engagementSignalService.test.ts`.

- **Explicit units required:** `activation_rate` / `weekly_active_ratio` (`pct`, `0..100`), `feature_breadth` / `ticket_backlog` (`count`, `>= 0`), `mrr_delta` (`usd`), `days_to_renewal` (`days`, `>= 0`), `session_duration` (`seconds`, `>= 0`).
- **Measured bad-input refusal (`runEngagementSignalBenchmark`):** naive permissive scorer refuses **0 / 8** malformed inputs -> strict `validateEngagementSignal` refuses **8 / 8** with typed `EngagementSignalError` (`EMPTY_INPUT`, `INVALID_METRIC`, `INVALID_UNIT`, `NON_FINITE`, `OUT_OF_RANGE`, `NEGATIVE_VALUE`, `FUTURE_TIMESTAMP`).
- **Run:** `npx vitest run services/engagementSignalService.test.ts` (`7 / 7` tests passing).
- **Limits:** scores deterministic weighted snapshots in memory without connecting directly to live billing or CRM APIs; stale signals are reported in `staleSignals` rather than dropped silently.

This project is licensed under the [MIT License](./LICENSE). Dependency licenses and any applicable third-party notices remain separate.

## Native core (Rust)

`rust/validate_url` is the Rust version of `validateUrl` in `utils/validation.ts`. It normalizes and validates HTTP(S) URLs with typed errors, zero external dependencies, and `#![forbid(unsafe_code)]`.

Why native: It runs without a Node or Python runtime, keeps zero `unwrap`/`expect`/`panic` calls, and rejects invalid ports and malformed authorities explicitly.

Run its tests: `cd rust && cargo test --all`

Parity: the Rust code and the original give the same answer on all 16 cases of `fixtures/validate_url.json`, which `scripts/native_fixtures.mjs` writes by running the original.

## Use it from an agent

```bash
git clone https://github.com/itsoumya-d/aeo_geo.git && cd aeo_geo
npm ci --ignore-scripts
mkdir -p ~/.claude/skills ~/.agents/skills && cp -r skills/aeo-geo-operator ~/.claude/skills/ && cp -r skills/aeo-geo-operator ~/.agents/skills/
```

First prompt to give the agent: `Run the aeo-geo-operator skill: type-check, verify rubric repair and country packs, run the offline source-watch fixtures, build, and ask me for approval before refreshing watch/ from live URLs.`

Measured via `npx vitest run services/agentSkill.test.ts`: `0 / 6` runnable skill checks before (`skills/aeo-geo-operator/SKILL.md` absent) -> `6 / 6` passing after. Limits: live `scripts/watch.py` refreshes require explicit human approval and never edit `packs/*/rules.json` automatically.
