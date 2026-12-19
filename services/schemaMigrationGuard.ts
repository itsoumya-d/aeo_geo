/**
 * Schema Migration Rollout & Rollback Guard
 * Analyzes versioned PostgreSQL/Supabase migration sets for ordering collisions,
 * lock-heavy DDL, destructive statements, and reversible rollback coverage.
 */

export interface MigrationFileInput {
  filename: string;
  upSql: string;
  downSql?: string;
}

export interface MigrationGuardOptions {
  /** Maximum risk score permitted while still marking a rollout safe (default 0). */
  maxRiskScore?: number;
}

export interface MigrationFinding {
  code:
    | 'DUPLICATE_VERSION'
    | 'BLOCKING_INDEX_BUILD'
    | 'DESTRUCTIVE_DDL'
    | 'TABLE_REWRITE_LOCK'
    | 'MISSING_ROLLBACK';
  severity: 'error' | 'warning';
  filename: string;
  message: string;
  remediation: string;
  riskPoints: number;
}

export interface RollbackStep {
  version: number;
  filename: string;
  sql: string;
  verified: boolean;
}

export interface MigrationPlanReport {
  totalMigrations: number;
  safeToApply: boolean;
  riskScore: number;
  rolloutOrder: string[];
  rollbackPlan: RollbackStep[];
  findings: MigrationFinding[];
}

export interface MigrationReader {
  listFiles: (directory: string) => Promise<string[]>;
  readFile: (filePath: string) => Promise<string>;
}

export class SchemaMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SchemaMigrationError';
  }
}

interface ParsedMigration extends MigrationFileInput {
  version: number;
}

function parseVersionPrefix(filename: string): number {
  if (!filename || typeof filename !== 'string' || !filename.trim()) {
    throw new SchemaMigrationError('filename is required for every migration entry');
  }
  const base = filename.split('/').pop() ?? filename;
  const match = base.match(/^(\d+)(?:_[A-Za-z0-9._-]+)?\.sql$/i);
  if (!match) {
    throw new SchemaMigrationError(
      `migration "${filename}" must start with a numeric version prefix (e.g. 001_init.sql)`,
    );
  }
  return Number.parseInt(match[1], 10);
}

function stripSqlComments(sql: string): string {
  return sql.replace(/--[^\n\r]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
}

function inferRollbackSql(cleanSql: string): string | null {
  const statements: string[] = [];
  for (const m of cleanSql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."]+)/gi)) {
    statements.push(`DROP TABLE IF EXISTS ${m[1]};`);
  }
  for (const m of cleanSql.matchAll(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_."]+)/gi)) {
    statements.push(`DROP INDEX IF EXISTS ${m[1]};`);
  }
  return statements.length > 0 ? statements.reverse().join('\n') : null;
}

function extractInlineDownSection(rawSql: string): string | undefined {
  const marker = rawSql.match(/^\s*--\s*(?:down|rollback)\b/im);
  if (!marker || marker.index === undefined) return undefined;
  const downPart = rawSql.slice(marker.index + marker[0].length).trim();
  return downPart.length > 0 ? downPart : undefined;
}

const DDL_RULES: Array<{
  code: MigrationFinding['code'];
  severity: MigrationFinding['severity'];
  pattern: RegExp;
  message: string;
  remediation: string;
  riskPoints: number;
}> = [
  {
    code: 'BLOCKING_INDEX_BUILD',
    severity: 'warning',
    pattern: /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?![\s\S]{0,40}\bCONCURRENTLY\b)/i,
    message: 'CREATE INDEX without CONCURRENTLY acquires a table write lock during build.',
    remediation: 'Use CREATE [UNIQUE] INDEX CONCURRENTLY outside an explicit transaction block.',
    riskPoints: 25,
  },
  {
    code: 'TABLE_REWRITE_LOCK',
    severity: 'warning',
    pattern: /\bALTER\s+COLUMN\b[\s\S]{0,60}\bSET\s+NOT\s+NULL\b/i,
    message: 'ALTER COLUMN ... SET NOT NULL takes an ACCESS EXCLUSIVE lock to scan all rows.',
    remediation: 'Add CHECK (col IS NOT NULL) NOT VALID first, then VALIDATE CONSTRAINT.',
    riskPoints: 20,
  },
  {
    code: 'DESTRUCTIVE_DDL',
    severity: 'error',
    pattern: /\b(?:DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE\s+TABLE)\b/i,
    message: 'Destructive DDL (DROP TABLE/COLUMN or TRUNCATE) cannot be safely auto-rolled back.',
    remediation: 'Split into expand/contract phases and back up data before dropping objects.',
    riskPoints: 40,
  },
];

export function analyzeMigrationPlan(
  migrations: MigrationFileInput[],
  options: MigrationGuardOptions = {},
): MigrationPlanReport {
  if (!Array.isArray(migrations) || migrations.length === 0) {
    throw new SchemaMigrationError('at least one migration is required');
  }
  const maxRiskScore = options.maxRiskScore ?? 0;
  if (typeof maxRiskScore !== 'number' || Number.isNaN(maxRiskScore) || maxRiskScore < 0) {
    throw new SchemaMigrationError('maxRiskScore must be a non-negative number');
  }

  const parsed: ParsedMigration[] = migrations.map((m) => {
    if (!m || typeof m !== 'object') throw new SchemaMigrationError('each migration entry must be an object');
    const version = parseVersionPrefix(m.filename);
    if (typeof m.upSql !== 'string' || !m.upSql.trim()) {
      throw new SchemaMigrationError(`migration "${m.filename}" upSql cannot be empty`);
    }
    return { ...m, version, downSql: m.downSql ?? extractInlineDownSection(m.upSql) };
  });

  parsed.sort((a, b) => a.version - b.version || a.filename.localeCompare(b.filename));
  const findings: MigrationFinding[] = [];
  const seenVersions = new Map<number, string>();
  const rollbackPlan: RollbackStep[] = [];
  let rawRisk = 0;

  for (const mig of parsed) {
    const previousFile = seenVersions.get(mig.version);
    if (previousFile) {
      findings.push({
        code: 'DUPLICATE_VERSION',
        severity: 'error',
        filename: mig.filename,
        message: `version ${mig.version} collides with ${previousFile}`,
        remediation: 'Renumber one migration to keep strict monotonic apply ordering.',
        riskPoints: 30,
      });
      rawRisk += 30;
    } else {
      seenVersions.set(mig.version, mig.filename);
    }

    const clean = stripSqlComments(mig.upSql);
    for (const rule of DDL_RULES) {
      if (rule.pattern.test(clean)) {
        findings.push({ code: rule.code, severity: rule.severity, filename: mig.filename, message: rule.message, remediation: rule.remediation, riskPoints: rule.riskPoints });
        rawRisk += rule.riskPoints;
      }
    }

    const explicitDown = mig.downSql?.trim();
    const inferredDown = explicitDown ? null : inferRollbackSql(clean);
    if (!explicitDown) {
      findings.push({
        code: 'MISSING_ROLLBACK',
        severity: 'warning',
        filename: mig.filename,
        message: 'Migration does not provide an explicit downSql rollback script.',
        remediation: inferredDown ? 'Verify and commit an explicit rollback script for deterministic down migrations.' : 'Author a custom downSql compensation script before applying.',
        riskPoints: 15,
      });
      rawRisk += 15;
    }
    rollbackPlan.push({
      version: mig.version,
      filename: mig.filename,
      sql: explicitDown || inferredDown || `-- manual rollback required for ${mig.filename}`,
      verified: Boolean(explicitDown),
    });
  }

  rollbackPlan.reverse();
  const riskScore = Math.min(100, Math.max(0, rawRisk));
  return {
    totalMigrations: parsed.length,
    safeToApply: riskScore <= maxRiskScore,
    riskScore,
    rolloutOrder: parsed.map((m) => m.filename),
    rollbackPlan,
    findings,
  };
}

export async function loadAndAuditMigrations(
  directory: string,
  reader: MigrationReader,
  options: MigrationGuardOptions = {},
): Promise<MigrationPlanReport> {
  if (!directory || !directory.trim()) throw new SchemaMigrationError('directory path is required');
  let entries: string[];
  try {
    entries = await reader.listFiles(directory);
  } catch (err) {
    throw new SchemaMigrationError(`failed to list migrations in "${directory}": ${err instanceof Error ? err.message : String(err)}`);
  }
  const sqlFiles = entries.filter((f) => f.toLowerCase().endsWith('.sql')).sort();
  const loaded: MigrationFileInput[] = [];
  for (const file of sqlFiles) {
    const fullPath = `${directory.replace(/\/+$/, '')}/${file}`;
    try {
      loaded.push({ filename: file, upSql: await reader.readFile(fullPath) });
    } catch (err) {
      throw new SchemaMigrationError(`failed to read migration "${file}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return analyzeMigrationPlan(loaded, options);
}
