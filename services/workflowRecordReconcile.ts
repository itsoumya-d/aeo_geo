/**
 * Cross-Department Workflow Record Reconciliation
 * Reconciles source and target integration records across departments, flagging
 * missing/extra IDs, duplicates, invalid metadata, and field drift.
 */

export type DepartmentCode = 'quality' | 'operations' | 'engineering' | 'finance' | 'hr' | 'supply_chain';
export type FieldValue = string | number | boolean | null | undefined;
export interface IntegrationRecord {
  id: string;
  department: DepartmentCode;
  updatedAt: string;
  fields: Record<string, FieldValue>;
}
export interface ReconcilePolicy {
  requiredFields: string[];
  compareFields: string[];
  allowedDepartments: DepartmentCode[];
  numericTolerance?: number;
  caseInsensitiveIds?: boolean;
  normalizeStrings?: boolean;
}
export type DiscrepancyCode =
  | 'duplicate_id' | 'missing_in_target' | 'extra_in_target'
  | 'missing_required_field' | 'invalid_department' | 'invalid_timestamp'
  | 'malformed_field' | 'field_mismatch';
export interface RecordDiscrepancy {
  code: DiscrepancyCode;
  recordId: string;
  side: 'source' | 'target' | 'both';
  field?: string;
  message: string;
}
export interface DepartmentStats { total: number; matched: number; drifted: number }
export interface ReconcileReport {
  status: 'clean' | 'drift_detected';
  totalSource: number;
  totalTarget: number;
  matchedCount: number;
  discrepancyCount: number;
  accuracyRate: number;
  discrepancies: RecordDiscrepancy[];
  departmentSummary: Record<string, DepartmentStats>;
}
export type ReconcileErrorStage = 'invalid_input' | 'invalid_policy' | 'source_load_failed' | 'target_load_failed';
export class ReconcileError extends Error {
  readonly stage: ReconcileErrorStage;
  constructor(stage: ReconcileErrorStage, message: string) {
    super(message);
    this.name = 'ReconcileError';
    this.stage = stage;
  }
}
export type RecordSourceLoader = () => Promise<IntegrationRecord[]>;

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/;
const isValidIso = (v: string): boolean => typeof v === 'string' && ISO_DATE_PREFIX.test(v.trim()) && Number.isFinite(Date.parse(v));
const normId = (id: string, ci: boolean): string => (ci ? id.trim().toLowerCase() : id.trim());

function validatePolicy(policy: ReconcilePolicy): number {
  if (!policy || !Array.isArray(policy.requiredFields) || !Array.isArray(policy.compareFields)) {
    throw new ReconcileError('invalid_policy', 'Policy must define requiredFields and compareFields arrays.');
  }
  const tol = policy.numericTolerance ?? 0;
  if (!Number.isFinite(tol) || tol < 0) {
    throw new ReconcileError('invalid_policy', 'numericTolerance must be a finite number >= 0.');
  }
  return tol;
}

function indexRecords(
  records: IntegrationRecord[], side: 'source' | 'target', ci: boolean, out: RecordDiscrepancy[],
): Map<string, IntegrationRecord> {
  if (!Array.isArray(records)) throw new ReconcileError('invalid_input', `${side} records must be an array.`);
  const map = new Map<string, IntegrationRecord>();
  for (const r of records) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id.trim()) {
      throw new ReconcileError('invalid_input', `${side} contains a malformed record or blank record id.`);
    }
    if (!r.fields || typeof r.fields !== 'object') {
      throw new ReconcileError('invalid_input', `${side} record "${r.id}" must include a fields object.`);
    }
    const key = normId(r.id, ci);
    if (map.has(key)) {
      out.push({ code: 'duplicate_id', recordId: r.id.trim(), side, message: `Duplicate normalized id "${key}" in ${side}.` });
      continue;
    }
    map.set(key, r);
  }
  return map;
}

function checkMetadata(
  r: IntegrationRecord, side: 'source' | 'target', depts: Set<string>, policy: ReconcilePolicy, out: RecordDiscrepancy[],
): boolean {
  let ok = true;
  if (!depts.has(r.department)) {
    out.push({ code: 'invalid_department', recordId: r.id, side, field: 'department', message: `Unknown department "${String(r.department)}".` });
    ok = false;
  }
  if (!isValidIso(r.updatedAt)) {
    out.push({ code: 'invalid_timestamp', recordId: r.id, side, field: 'updatedAt', message: `Invalid ISO timestamp "${String(r.updatedAt)}".` });
    ok = false;
  }
  for (const f of policy.requiredFields) {
    const v = r.fields[f];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
      out.push({ code: 'missing_required_field', recordId: r.id, side, field: f, message: `Required field "${f}" missing in ${side}.` });
      ok = false;
    }
  }
  for (const f of policy.compareFields) {
    if (typeof r.fields[f] === 'number' && !Number.isFinite(r.fields[f] as number)) {
      out.push({ code: 'malformed_field', recordId: r.id, side, field: f, message: `Non-finite number in "${f}" (${side}).` });
      ok = false;
    }
  }
  return ok;
}

function valuesMatch(a: FieldValue, b: FieldValue, tol: number, normStr: boolean): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol + 1e-12;
  }
  if (typeof a === 'string' && typeof b === 'string' && normStr) {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  return a === b;
}

export function reconcileWorkflowRecords(
  source: IntegrationRecord[], target: IntegrationRecord[], policy: ReconcilePolicy,
): ReconcileReport {
  const tol = validatePolicy(policy);
  const ci = policy.caseInsensitiveIds ?? true;
  const normStr = policy.normalizeStrings ?? true;
  const depts = new Set<string>(policy.allowedDepartments);
  const discrepancies: RecordDiscrepancy[] = [];
  const srcMap = indexRecords(source, 'source', ci, discrepancies);
  const tgtMap = indexRecords(target, 'target', ci, discrepancies);
  const dupKeys = new Set(discrepancies.filter((d) => d.code === 'duplicate_id').map((d) => normId(d.recordId, ci)));
  const departmentSummary: Record<string, DepartmentStats> = {};
  let matchedCount = 0;

  for (const [key, src] of srcMap.entries()) {
    const stats = (departmentSummary[String(src.department)] ??= { total: 0, matched: 0, drifted: 0 });
    stats.total += 1;
    const srcOk = checkMetadata(src, 'source', depts, policy, discrepancies);
    const tgt = tgtMap.get(key);
    if (!tgt) {
      discrepancies.push({ code: 'missing_in_target', recordId: src.id, side: 'target', message: `Missing "${src.id}" in target.` });
      stats.drifted += 1;
      continue;
    }
    const tgtOk = checkMetadata(tgt, 'target', depts, policy, discrepancies);
    let fieldsOk = true;
    for (const f of policy.compareFields) {
      if (!valuesMatch(src.fields[f], tgt.fields[f], tol, normStr)) {
        discrepancies.push({ code: 'field_mismatch', recordId: src.id, side: 'both', field: f, message: `"${f}": ${String(src.fields[f])} != ${String(tgt.fields[f])}.` });
        fieldsOk = false;
      }
    }
    if (srcOk && tgtOk && fieldsOk && !dupKeys.has(key)) {
      matchedCount += 1;
      stats.matched += 1;
    } else {
      stats.drifted += 1;
    }
  }
  for (const [key, tgt] of tgtMap.entries()) {
    if (!srcMap.has(key)) {
      discrepancies.push({ code: 'extra_in_target', recordId: tgt.id, side: 'target', message: `Extra "${tgt.id}" in target.` });
    }
  }
  const denom = Math.max(srcMap.size, tgtMap.size);
  return {
    status: discrepancies.length === 0 ? 'clean' : 'drift_detected',
    totalSource: source.length,
    totalTarget: target.length,
    matchedCount,
    discrepancyCount: discrepancies.length,
    accuracyRate: denom === 0 ? 1 : Number((matchedCount / denom).toFixed(4)),
    discrepancies,
    departmentSummary,
  };
}

export async function reconcileFromSources(
  loadSource: RecordSourceLoader, loadTarget: RecordSourceLoader, policy: ReconcilePolicy,
): Promise<ReconcileReport> {
  let source: IntegrationRecord[];
  try { source = await loadSource(); } catch (err) {
    throw new ReconcileError('source_load_failed', `Failed to load source records: ${err instanceof Error ? err.message : String(err)}`);
  }
  let target: IntegrationRecord[];
  try { target = await loadTarget(); } catch (err) {
    throw new ReconcileError('target_load_failed', `Failed to load target records: ${err instanceof Error ? err.message : String(err)}`);
  }
  return reconcileWorkflowRecords(source, target, policy);
}
