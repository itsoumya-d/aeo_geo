import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateCountryCompliance, type WatchLatestState } from './countryComplianceService';

describe('Regulatory Source Watch & Runtime Freshness', () => {
  it('attaches staleSourceWarnings when watch/latest.json has a change newer than rule checked_on', () => {
    const mockWatchLatest: WatchLatestState = {
      checked_on: '2026-12-10',
      sources: {
        'https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/cookies-and-similar-technologies/': {
          country: 'gb',
          rule_ids: ['GB-PECR-REG6-COOKIES'],
          content_sha256: 'abc123',
          last_changed_on: '2026-12-10',
          last_checked_on: '2026-12-10',
          status: 'ok',
          lines: [],
        },
      },
    };

    const report = evaluateCountryCompliance(
      {
        domain: 'app.example.co.uk',
        isCommercialDigitalService: true,
        impressum: {
          legalName: 'Example Ltd',
          registerNumber: '12345678',
          streetAddress: '10 Downing St, London',
          registrationJurisdiction: 'England and Wales',
        },
        cookies: { usesNonEssentialTracking: true, hasPriorGdprConsent: true },
        dataProtection: { dataBreachNotifyHours: 24 },
      },
      'gb',
      { timeZone: 'Europe/London', watchLatest: mockWatchLatest },
    );

    expect(report.compliant).toBe(true);
    expect(report.timeZone).toBe('Europe/London');
    expect(report.staleSourceWarnings.length).toBe(1);
    expect(report.staleSourceWarnings[0]).toContain('GB-PECR-REG6-COOKIES');
    expect(report.staleSourceWarnings[0]).toContain('2026-12-10');
  });

  it('returns empty staleSourceWarnings when checked_on >= last_changed_on and defaults timeZone from settings', () => {
    const freshWatchLatest: WatchLatestState = {
      checked_on: '2026-12-06',
      sources: {
        'https://www.gesetze-im-internet.de/ddg/__5.html': {
          country: 'de',
          rule_ids: ['DE-DDG-5-IMPRESSUM'],
          content_sha256: 'def456',
          last_changed_on: '2026-12-01',
          last_checked_on: '2026-12-06',
          status: 'ok',
          lines: [],
        },
      },
    };

    const report = evaluateCountryCompliance(
      {
        domain: 'shop.example.de',
        isCommercialDigitalService: true,
        isLegalEntity: true,
        impressum: {
          legalName: 'Beispiel GmbH',
          streetAddress: 'Friedrichstrasse 10, Berlin',
          email: 'hello@example.de',
          legalForm: 'GmbH',
          authorizedRepresentative: 'Max Mustermann',
        },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: { automatedProcessingStaffCount: 5 },
      },
      'de',
      { watchLatest: freshWatchLatest },
    );

    expect(report.staleSourceWarnings).toEqual([]);
    expect(report.timeZone.length).toBeGreaterThan(0);
  });

  it('runs scripts/watch.py offline against fixture files: writes 1 dated file on 1-line edit and 0 on unchanged', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'aeo-watch-test-'));
    try {
      const htmlPath = join(tmpDir, 'source.html');
      const lockPath = join(tmpDir, 'sources.lock.json');
      const watchDir = join(tmpDir, 'watch');
      const fileUrl = `file://${htmlPath}`;

      writeFileSync(
        htmlPath,
        '<html><body><h1>UK Reg</h1><p>Cookie consent required.</p></body></html>',
        'utf-8',
      );
      writeFileSync(
        lockPath,
        JSON.stringify(
          {
            checked_on: '2026-12-05',
            sources: [
              {
                rule_id: 'GB-PECR-6-COOKIE-CONSENT',
                country: 'gb',
                title: 'PECR Reg 6',
                source_url: fileUrl,
                checked_on: '2026-12-05',
              },
            ],
          },
          null,
          2,
        ),
        'utf-8',
      );

      // Run 1: baseline creation
      execFileSync(
        'python3',
        ['scripts/watch.py', '--lock', lockPath, '--watch-dir', watchDir, '--date', '2026-12-06', '--allow-file-urls'],
        { cwd: process.cwd(), encoding: 'utf-8' },
      );

      // Run 2: unchanged HTML writes no dated change file
      execFileSync(
        'python3',
        ['scripts/watch.py', '--lock', lockPath, '--watch-dir', watchDir, '--date', '2026-12-07', '--allow-file-urls'],
        { cwd: process.cwd(), encoding: 'utf-8' },
      );
      expect(existsSync(join(watchDir, 'gb', '2026-12-07.json'))).toBe(false);

      // Run 3: edit 1 line in fixture HTML -> writes dated file
      writeFileSync(
        htmlPath,
        '<html><body><h1>UK Reg</h1><p>Explicit opt-in consent required.</p></body></html>',
        'utf-8',
      );
      execFileSync(
        'python3',
        ['scripts/watch.py', '--lock', lockPath, '--watch-dir', watchDir, '--date', '2026-12-08', '--allow-file-urls'],
        { cwd: process.cwd(), encoding: 'utf-8' },
      );

      const datedFile = join(watchDir, 'gb', '2026-12-08.json');
      expect(existsSync(datedFile)).toBe(true);
      const dated = JSON.parse(readFileSync(datedFile, 'utf-8'));
      expect(dated.changes).toHaveLength(1);
      expect(dated.changes[0].changed_lines.join(' ')).toContain('Explicit opt-in consent required.');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
