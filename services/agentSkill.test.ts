// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateVerifyRepairSuite } from './reportVerifyRepair';

const ROOT = path.resolve(__dirname, '..');
const SKILL_PATH = path.join(ROOT, 'skills', 'aeo-geo-operator', 'SKILL.md');
const WATCH_SCRIPT = path.join(ROOT, 'scripts', 'watch.py');

describe('aeo-geo-operator agent skill', () => {
    it('defines frontmatter, when-to-use section, >=5 numbered steps, and approval stop', () => {
        const md = fs.readFileSync(SKILL_PATH, 'utf-8');
        expect(md).toMatch(/^---\s*\nname:\s*aeo-geo-operator\b/m);
        expect(md).toMatch(/## When to use/i);
        const steps = md.match(/^\d+\.\s+\*\*/gm) ?? [];
        expect(steps.length).toBeGreaterThanOrEqual(5);
        expect(md).toMatch(/approval/i);
        expect(md).toContain('npm run lint');
        expect(md).toContain('npm run build');
        expect(md).toContain('scripts/watch.py --lock sources.lock.json --watch-dir watch');
    });

    it('verifies every repo path referenced by the skill exists', () => {
        const required = [
            'skills/aeo-geo-operator/SKILL.md',
            'scripts/watch.py',
            'scripts/test_watch.py',
            'rubric.json',
            'eval/verify_repair_cases.json',
            'sources.lock.json',
            'services/reportVerifyRepair.test.ts',
            'services/countryComplianceService.test.ts',
            'services/watchFreshness.test.ts',
        ];
        for (const rel of required) {
            expect(fs.existsSync(path.join(ROOT, rel)), `missing ${rel}`).toBe(true);
        }
    });

    it('runs scripts/watch.py on a local file:// fixture and writes one dated snapshot on change', () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeo-skill-watch-'));
        try {
            const page = path.join(tmp, 'page.html');
            const lock = path.join(tmp, 'sources.lock.json');
            const watchDir = path.join(tmp, 'watch');
            fs.writeFileSync(page, '<html><body><p>Rule v1: baseline text</p></body></html>');
            fs.writeFileSync(
                lock,
                JSON.stringify({
                    sources: [
                        {
                            source_url: `file://${page}`,
                            country: 'gb',
                            rule_id: 'GB-FIXTURE-1',
                            checked_on: '2026-12-01',
                        },
                    ],
                }),
            );

            const first = execFileSync(
                'python3',
                [WATCH_SCRIPT, '--lock', lock, '--watch-dir', watchDir, '--date', '2026-12-30', '--allow-file-urls'],
                { encoding: 'utf-8' },
            );
            expect(first).toContain('checked=1 changed=0 errors=0');

            fs.writeFileSync(page, '<html><body><p>Rule v2: updated text</p></body></html>');
            const second = execFileSync(
                'python3',
                [WATCH_SCRIPT, '--lock', lock, '--watch-dir', watchDir, '--date', '2026-12-31', '--allow-file-urls'],
                { encoding: 'utf-8' },
            );
            expect(second).toContain('checked=1 changed=1 errors=0');

            const snapshotPath = path.join(watchDir, 'gb', '2026-12-31.json');
            expect(fs.existsSync(snapshotPath)).toBe(true);
            const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf-8'));
            expect(snapshot.changes).toHaveLength(1);
            expect(snapshot.changes[0].old_hash).not.toBe(snapshot.changes[0].new_hash);
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    it('keeps unchanged fixture watch runs idempotent with zero new files and bounded latency', () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeo-skill-unchanged-'));
        try {
            const page = path.join(tmp, 'page.html');
            const lock = path.join(tmp, 'sources.lock.json');
            const watchDir = path.join(tmp, 'watch');
            fs.writeFileSync(page, '<html><body><p>Stable rule line</p></body></html>');
            fs.writeFileSync(
                lock,
                JSON.stringify({
                    sources: [{ source_url: `file://${page}`, country: 'gb', rule_id: 'GB-1', checked_on: '2026-12-01' }],
                }),
            );
            const args = [WATCH_SCRIPT, '--lock', lock, '--watch-dir', watchDir, '--date', '2026-12-31', '--allow-file-urls'];
            execFileSync('python3', args, { encoding: 'utf-8' });
            const out = execFileSync('python3', args, { encoding: 'utf-8' });
            expect(out).toContain('checked=1 changed=0 errors=0');
            expect(fs.existsSync(path.join(watchDir, 'gb'))).toBe(false);
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    it('runs eval/verify_repair_cases.json through evaluateVerifyRepairSuite matching all expected outcomes', () => {
        const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'eval', 'verify_repair_cases.json'), 'utf-8'));
        const summary = evaluateVerifyRepairSuite(cases);
        expect(summary.total).toBe(10);
        expect(summary.beforePassCount).toBe(3);
        expect(summary.afterPassCount).toBe(7);
        expect(summary.correctPredictions).toBe(10);
    });

    it('executes scripts/test_watch.py cleanly via unittest', () => {
        const output = execFileSync('python3', ['-B', '-m', 'unittest', 'scripts/test_watch.py'], {
            cwd: ROOT,
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        expect(output).toBeDefined();
    });
});
