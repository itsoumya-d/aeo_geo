import { describe, it, expect } from 'vitest';
import {
  analyzeMigrationPlan,
  loadAndAuditMigrations,
  SchemaMigrationError,
  type MigrationFileInput,
  type MigrationReader,
} from './schemaMigrationGuard';

describe('Schema Migration Rollout & Rollback Guard', () => {
  it('normal case: approves monotonic idempotent migrations with concurrent indexes and explicit rollback', () => {
    const migrations: MigrationFileInput[] = [
      {
        filename: '001_create_workspaces.sql',
        upSql: `
          CREATE TABLE IF NOT EXISTS public.workspaces (
            id UUID PRIMARY KEY,
            name TEXT NOT NULL
          );
        `,
        downSql: 'DROP TABLE IF EXISTS public.workspaces;',
      },
      {
        filename: '002_add_workspace_slug.sql',
        upSql: `
          ALTER TABLE public.workspaces ADD COLUMN IF NOT EXISTS slug TEXT;
          CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_workspaces_slug ON public.workspaces (slug);
        `,
        downSql: `
          DROP INDEX IF EXISTS idx_workspaces_slug;
          ALTER TABLE public.workspaces DROP COLUMN IF EXISTS slug;
        `,
      },
    ];

    const report = analyzeMigrationPlan(migrations);
    expect(report.safeToApply).toBe(true);
    expect(report.riskScore).toBe(0);
    expect(report.rolloutOrder).toEqual(['001_create_workspaces.sql', '002_add_workspace_slug.sql']);
    expect(report.rollbackPlan.map((step) => step.filename)).toEqual([
      '002_add_workspace_slug.sql',
      '001_create_workspaces.sql',
    ]);
    expect(report.rollbackPlan[0].verified).toBe(true);
  });

  it('empty input: rejects null, empty list, or whitespace-only migration SQL with explicit error', () => {
    expect(() => analyzeMigrationPlan(null as unknown as MigrationFileInput[])).toThrowError(SchemaMigrationError);
    expect(() => analyzeMigrationPlan([])).toThrowError('at least one migration is required');
    expect(() =>
      analyzeMigrationPlan([{ filename: '001_empty.sql', upSql: '   \n\t  ' }]),
    ).toThrowError('upSql cannot be empty');
  });

  it('malformed input: rejects missing numeric version prefix or blank filename', () => {
    expect(() =>
      analyzeMigrationPlan([{ filename: '', upSql: 'CREATE TABLE a (id INT);' }]),
    ).toThrowError('filename is required');
    expect(() =>
      analyzeMigrationPlan([{ filename: 'initial_schema.sql', upSql: 'CREATE TABLE a (id INT);' }]),
    ).toThrowError('must start with a numeric version prefix');
  });

  it('boundary value: handles single migration and exact maxRiskScore threshold boundary', () => {
    const single: MigrationFileInput[] = [
      {
        filename: '001_init.sql',
        upSql: 'CREATE INDEX idx_audits_url ON audits(domain_url);',
        downSql: 'DROP INDEX IF EXISTS idx_audits_url;',
      },
    ];
    // Blocking index without CONCURRENTLY incurs 25 risk points
    const passAtExactBoundary = analyzeMigrationPlan(single, { maxRiskScore: 25 });
    expect(passAtExactBoundary.riskScore).toBe(25);
    expect(passAtExactBoundary.safeToApply).toBe(true);

    const failOnePointBelow = analyzeMigrationPlan(single, { maxRiskScore: 24 });
    expect(failOnePointBelow.safeToApply).toBe(false);
    expect(failOnePointBelow.findings.some((f) => f.code === 'BLOCKING_INDEX_BUILD')).toBe(true);
  });

  it('dependency failure: surfaces clear SchemaMigrationError when migration storage fails or returns bad entries', async () => {
    const failingReader: MigrationReader = {
      listFiles: async () => {
        throw new Error('ENOENT: supabase/migrations not found');
      },
      readFile: async () => '',
    };
    await expect(loadAndAuditMigrations('supabase/migrations', failingReader)).rejects.toThrowError(
      SchemaMigrationError,
    );

    const corruptFileReader: MigrationReader = {
      listFiles: async () => ['001_init.sql'],
      readFile: async () => {
        throw new Error('EACCES: permission denied');
      },
    };
    await expect(loadAndAuditMigrations('supabase/migrations', corruptFileReader)).rejects.toThrowError(
      /failed to read migration/i,
    );
  });

  it('invariant property: rollback order strictly reverses rollout, riskScore stays within [0, 100], and detects 6/6 unsafe benchmark cases', () => {
    const unsafeFixtures: Array<{ name: string; files: MigrationFileInput[]; expectedCode: string }> = [
      {
        name: 'duplicate version prefix',
        files: [
          { filename: '009_credits.sql', upSql: 'CREATE TABLE IF NOT EXISTS c (id INT);', downSql: 'DROP TABLE IF EXISTS c;' },
          { filename: '009_cron.sql', upSql: 'CREATE TABLE IF NOT EXISTS s (id INT);', downSql: 'DROP TABLE IF EXISTS s;' },
        ],
        expectedCode: 'DUPLICATE_VERSION',
      },
      {
        name: 'blocking index',
        files: [{ filename: '001_idx.sql', upSql: 'CREATE INDEX idx_u ON users(email);', downSql: 'DROP INDEX idx_u;' }],
        expectedCode: 'BLOCKING_INDEX_BUILD',
      },
      {
        name: 'destructive drop without guard',
        files: [{ filename: '002_drop.sql', upSql: 'DROP TABLE audits;', downSql: '' }],
        expectedCode: 'DESTRUCTIVE_DDL',
      },
      {
        name: 'set not null table lock',
        files: [{ filename: '003_nn.sql', upSql: 'ALTER TABLE workspaces ALTER COLUMN slug SET NOT NULL;', downSql: 'ALTER TABLE workspaces ALTER COLUMN slug DROP NOT NULL;' }],
        expectedCode: 'TABLE_REWRITE_LOCK',
      },
      {
        name: 'missing rollback sql',
        files: [{ filename: '004_norollback.sql', upSql: 'CREATE TABLE IF NOT EXISTS notes (id INT);' }],
        expectedCode: 'MISSING_ROLLBACK',
      },
      {
        name: 'truncate table',
        files: [{ filename: '005_trunc.sql', upSql: 'TRUNCATE TABLE audit_logs;', downSql: '' }],
        expectedCode: 'DESTRUCTIVE_DDL',
      },
    ];

    let detected = 0;
    for (const fixture of unsafeFixtures) {
      const report = analyzeMigrationPlan(fixture.files);
      expect(report.riskScore).toBeGreaterThanOrEqual(0);
      expect(report.riskScore).toBeLessThanOrEqual(100);
      expect([...report.rollbackPlan].reverse().map((s) => s.filename)).toEqual(report.rolloutOrder);
      if (report.findings.some((f) => f.code === fixture.expectedCode)) {
        detected += 1;
      }
    }
    expect(detected).toBe(unsafeFixtures.length);
  });
});
