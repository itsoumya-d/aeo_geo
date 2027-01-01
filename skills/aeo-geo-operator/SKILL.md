---
name: aeo-geo-operator
description: Run aeo_geo type-checks, report rubric verify-and-repair checks, country compliance tests, offline regulatory source watch checks, and production builds safely from Claude Code, Codex, or Cursor.
---

# aeo-geo-operator

## When to use

Use this skill whenever an agent is asked to verify `aeo_geo`, inspect report rubric repair scores (`rubric.json`), validate country compliance packs, run the offline regulatory source watcher against fixtures, build the frontend, or refresh `watch/` snapshots from live official sources. Every read-only check runs without modifying tracked files; Step 6 modifies `watch/` and must stop for explicit human approval before running.

## Steps

1. **Check TypeScript types (read-only)**
   - Command: `npm run lint`
   - Good result: exits `0` with zero TypeScript errors from `tsc --noEmit`.

2. **Verify the report rubric and repair loop (read-only)**
   - Command: `npx vitest run services/reportVerifyRepair.test.ts`
   - Good result: exits `0` with `6 / 6` tests passing and `eval/verify_repair_cases.json` matching all `10 / 10` expected outcomes (`3 / 10` before repair -> `7 / 10` after).

3. **Verify country compliance rule packs and runtime staleness checks (read-only)**
   - Command: `npx vitest run services/countryComplianceService.test.ts services/watchFreshness.test.ts`
   - Good result: exits `0` with all country-pack and staleness-warning tests passing.

4. **Run the offline regulatory source-watch fixture tests (read-only)**
   - Command: `python3 -m unittest scripts/test_watch.py`
   - Good result: exits `0` (`Ran 4 tests` OK, confirming unchanged fixtures write nothing, 1-line diffs write one dated snapshot, and errors exit cleanly).

5. **Run the frontend production build (read-only source check)**
   - Command: `npm run build`
   - Good result: exits `0` and Vite writes the production bundle under `dist/` with zero build errors.

6. **Refresh live regulatory watch snapshots (WRITES `watch/` — stop for human approval first)**
   - Ask the user for explicit approval before executing because this step hits external official URLs and writes `watch/latest.json` and dated `watch/<country>/<YYYY-MM-DD>.json` files. Never edit `packs/*/rules.json` automatically.
   - Command (only after approval): `python3 scripts/watch.py --lock sources.lock.json --watch-dir watch`
   - Good result: exits `0` and prints `watch date=YYYY-MM-DD checked=<n> changed=<c> errors=<e>`. Review any written snapshot diff with a human before committing.
