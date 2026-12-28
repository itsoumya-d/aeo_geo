import { describe, expect, it } from 'vitest';
import {
  ReconcileError, reconcileFromSources, reconcileWorkflowRecords,
  type DepartmentCode, type IntegrationRecord, type ReconcilePolicy,
} from './workflowRecordReconcile';

const POLICY: ReconcilePolicy = {
  requiredFields: ['status', 'owner'],
  compareFields: ['status', 'owner', 'amount'],
  allowedDepartments: ['quality', 'operations', 'engineering', 'finance', 'hr', 'supply_chain'],
  numericTolerance: 0.01,
  caseInsensitiveIds: true,
  normalizeStrings: true,
};

const rec = (overrides: Partial<IntegrationRecord> = {}): IntegrationRecord => ({
  id: 'REC-101', department: 'operations', updatedAt: '2026-12-28T06:00:00Z',
  fields: { status: 'approved', owner: 'ops-lead', amount: 120.5 }, ...overrides,
});

const naiveMissingIds = (src: IntegrationRecord[], tgt: IntegrationRecord[]): number => {
  const ids = new Set(tgt.map((r) => r.id));
  return src.filter((r) => !ids.has(r.id)).length;
};

describe('workflowRecordReconcile', () => {
  it('reconciles valid cross-department records and summarizes departments', () => {
    const src = [
      rec({ id: 'REC-1', department: 'finance', fields: { status: 'Approved ', owner: 'fin-a', amount: 100.0 } }),
      rec({ id: 'REC-2', department: 'quality', fields: { status: 'open', owner: 'qa-lead', amount: 12 } }),
      rec({ id: 'REC-3', department: 'supply_chain', fields: { status: 'shipped', owner: 'sc-ops', amount: 45 } }),
    ];
    const tgt = [
      rec({ id: 'rec-1', department: 'finance', fields: { status: 'approved', owner: 'fin-a', amount: 100.005 } }),
      rec({ id: 'REC-2', department: 'quality', fields: { status: 'open', owner: 'qa-lead', amount: 12 } }),
      rec({ id: 'REC-3', department: 'supply_chain', fields: { status: 'shipped', owner: 'sc-ops', amount: 45 } }),
    ];
    const report = reconcileWorkflowRecords(src, tgt, POLICY);
    expect(report.status).toBe('clean');
    expect(report.matchedCount).toBe(3);
    expect(report.accuracyRate).toBe(1);
    expect(report.departmentSummary.finance).toEqual({ total: 1, matched: 1, drifted: 0 });
  });

  it('handles empty source and target arrays cleanly', () => {
    const report = reconcileWorkflowRecords([], [], POLICY);
    expect(report).toMatchObject({ status: 'clean', totalSource: 0, totalTarget: 0, matchedCount: 0, accuracyRate: 1, discrepancies: [] });
  });

  it('rejects malformed inputs and flags invalid timestamps, departments, and numbers', () => {
    expect(() => reconcileWorkflowRecords('bad' as unknown as IntegrationRecord[], [], POLICY)).toThrow(ReconcileError);
    expect(() => reconcileWorkflowRecords([rec({ id: '   ' })], [], POLICY)).toThrow(/blank record id/i);
    const report = reconcileWorkflowRecords(
      [
        rec({ id: 'R1', updatedAt: 'not-a-date' }),
        rec({ id: 'R2', department: 'unknown_team' as DepartmentCode }),
        rec({ id: 'R3', fields: { status: 'open', owner: 'ops', amount: Number.NaN } }),
      ],
      [rec({ id: 'R1' }), rec({ id: 'R2' }), rec({ id: 'R3', fields: { status: 'open', owner: 'ops', amount: 10 } })],
      POLICY,
    );
    const codes = report.discrepancies.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['invalid_timestamp', 'invalid_department', 'malformed_field']));
    expect(report.status).toBe('drift_detected');
  });

  it('enforces exact numeric tolerance boundary and rejects negative tolerance', () => {
    expect(() => reconcileWorkflowRecords([], [], { ...POLICY, numericTolerance: -0.01 })).toThrow(ReconcileError);
    expect(reconcileWorkflowRecords([rec({ id: 'B1', fields: { status: 'paid', owner: 'f', amount: 100 } })], [rec({ id: 'B1', fields: { status: 'paid', owner: 'f', amount: 100.01 } })], POLICY).status).toBe('clean');
    const over = reconcileWorkflowRecords([rec({ id: 'B2', fields: { status: 'paid', owner: 'f', amount: 100 } })], [rec({ id: 'B2', fields: { status: 'paid', owner: 'f', amount: 100.011 } })], POLICY);
    expect(over.status).toBe('drift_detected');
    expect(over.discrepancies.some((d) => d.code === 'field_mismatch' && d.field === 'amount')).toBe(true);
  });

  it('wraps upstream source and target loader failures with stage errors', async () => {
    await expect(reconcileFromSources(async () => { throw new Error('ETIMEDOUT'); }, async () => [], POLICY))
      .rejects.toMatchObject({ name: 'ReconcileError', stage: 'source_load_failed' });
    await expect(reconcileFromSources(async () => [rec()], async () => { throw new Error('HTTP 503'); }, POLICY))
      .rejects.toMatchObject({ name: 'ReconcileError', stage: 'target_load_failed' });
  });

  it('preserves count and accuracy invariants under record permutation', () => {
    const depts: DepartmentCode[] = ['quality', 'operations', 'engineering', 'finance', 'hr', 'supply_chain'];
    const src = Array.from({ length: 12 }, (_, i) => rec({ id: `REC-${i + 1}`, department: depts[i % depts.length], fields: { status: 'active', owner: `o-${i}`, amount: i * 10 } }));
    const report = reconcileWorkflowRecords(src, [...src].reverse(), POLICY);
    const deptSum = Object.values(report.departmentSummary).reduce((acc, s) => acc + s.total, 0);
    expect(report).toMatchObject({ matchedCount: 12, discrepancyCount: 0, accuracyRate: 1 });
    expect(deptSum).toBe(src.length);
  });

  it('catches 12/12 fixed eval cases versus 2/12 naive ID-only diff', () => {
    const cases: Array<{ src: IntegrationRecord[]; tgt: IntegrationRecord[]; drift: boolean }> = [
      { src: [rec({ id: 'C1' })], tgt: [], drift: true },
      { src: [], tgt: [rec({ id: 'C2' })], drift: true },
      { src: [rec({ id: 'C3' }), rec({ id: 'c3' })], tgt: [rec({ id: 'C3' })], drift: true },
      { src: [rec({ id: 'C4' })], tgt: [rec({ id: 'C4' }), rec({ id: 'C4' })], drift: true },
      { src: [rec({ id: 'C5', fields: { status: 'open', owner: 'a', amount: 1 } })], tgt: [rec({ id: 'C5', fields: { status: 'closed', owner: 'a', amount: 1 } })], drift: true },
      { src: [rec({ id: 'C6', fields: { status: 'open', owner: 'a', amount: 1 } })], tgt: [rec({ id: 'C6', fields: { status: 'open', owner: 'b', amount: 1 } })], drift: true },
      { src: [rec({ id: 'C7', fields: { status: 'open', owner: 'a', amount: 10 } })], tgt: [rec({ id: 'C7', fields: { status: 'open', owner: 'a', amount: 10.5 } })], drift: true },
      { src: [rec({ id: 'C8', fields: { status: 'open', owner: '  ', amount: 1 } })], tgt: [rec({ id: 'C8', fields: { status: 'open', owner: 'a', amount: 1 } })], drift: true },
      { src: [rec({ id: 'C9', department: 'legal' as DepartmentCode })], tgt: [rec({ id: 'C9' })], drift: true },
      { src: [rec({ id: 'C10', updatedAt: '2026-13-99' })], tgt: [rec({ id: 'C10' })], drift: true },
      { src: [rec({ id: 'C11', fields: { status: 'open', owner: 'a', amount: Infinity } })], tgt: [rec({ id: 'C11' })], drift: true },
      { src: [rec({ id: 'C12' })], tgt: [rec({ id: 'c12' })], drift: false },
    ];
    const naive = cases.filter((c) => (naiveMissingIds(c.src, c.tgt) > 0) === c.drift).length;
    const engine = cases.filter((c) => (reconcileWorkflowRecords(c.src, c.tgt, POLICY).status === 'drift_detected') === c.drift).length;
    console.info(`workflowRecordReconcile eval: naive=${naive}/${cases.length} -> engine=${engine}/${cases.length}`);
    expect(naive).toBe(2);
    expect(engine).toBe(12);
  });
});
