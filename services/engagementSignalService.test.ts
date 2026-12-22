import { describe, expect, it } from 'vitest';
import {
  EngagementSignalError,
  runEngagementSignalBenchmark,
  scoreAccountEngagement,
  validateEngagementSignal,
  type EngagementPolicy,
  type EngagementSignal,
} from './engagementSignalService';

const POLICY: EngagementPolicy = {
  nowIso: '2026-12-22T12:00:00Z',
  healthyMinScore: 70,
  watchMinScore: 45,
  staleAfterDays: 30,
};

function makeCleanSignals(overrides: Partial<Record<EngagementSignal['metric'], Partial<EngagementSignal>>> = {}): EngagementSignal[] {
  const base: EngagementSignal[] = [
    { accountId: 'acct-1', metric: 'activation_rate', value: 85, unit: 'pct', observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'acct-1', metric: 'weekly_active_ratio', value: 78, unit: 'pct', observedAt: '2026-12-21T00:00:00Z' },
    { accountId: 'acct-1', metric: 'feature_breadth', value: 6, unit: 'count', observedAt: '2026-12-21T00:00:00Z' },
    { accountId: 'acct-1', metric: 'ticket_backlog', value: 1, unit: 'count', observedAt: '2026-12-21T00:00:00Z' },
    { accountId: 'acct-1', metric: 'mrr_delta', value: 500, unit: 'usd', observedAt: '2026-12-21T00:00:00Z' },
    { accountId: 'acct-1', metric: 'days_to_renewal', value: 120, unit: 'days', observedAt: '2026-12-21T00:00:00Z' },
    { accountId: 'acct-1', metric: 'session_duration', value: 420, unit: 'seconds', observedAt: '2026-12-21T00:00:00Z' },
  ];
  return base.map((s) => ({ ...s, ...(overrides[s.metric] ?? {}) }));
}

describe('engagementSignalService', () => {
  it('scores healthy and at-risk accounts deterministically (normal case)', () => {
    const healthy = scoreAccountEngagement('acct-1', makeCleanSignals(), POLICY);
    expect(healthy.band).toBe('healthy');
    expect(healthy.score).toBeGreaterThanOrEqual(70);
    expect(healthy.staleSignals).toHaveLength(0);

    const risk = scoreAccountEngagement(
      'acct-1',
      makeCleanSignals({
        activation_rate: { value: 15 },
        weekly_active_ratio: { value: 12 },
        feature_breadth: { value: 1 },
        ticket_backlog: { value: 12 },
        mrr_delta: { value: -900 },
        session_duration: { value: 30 },
      }),
      POLICY,
    );
    expect(risk.band).toBe('at_risk');
    expect(risk.score).toBeLessThan(45);
  });

  it('rejects empty accountId and empty signals list', () => {
    expect(() => scoreAccountEngagement('   ', makeCleanSignals(), POLICY)).toThrow(EngagementSignalError);
    expect(() => scoreAccountEngagement('acct-1', [], POLICY)).toThrow(/non-empty/);
  });

  it('rejects missing/mismatched units, NaN, out-of-range pct, negative counts, and future timestamps', () => {
    expect(() =>
      validateEngagementSignal({ accountId: 'acct-1', metric: 'activation_rate', value: 50, unit: 'days', observedAt: '2026-12-20T00:00:00Z' }, POLICY),
    ).toThrow(/unit/i);
    expect(() =>
      validateEngagementSignal({ accountId: 'acct-1', metric: 'activation_rate', value: 105, unit: 'pct', observedAt: '2026-12-20T00:00:00Z' }, POLICY),
    ).toThrow(/range/i);
    expect(() =>
      validateEngagementSignal({ accountId: 'acct-1', metric: 'ticket_backlog', value: -2, unit: 'count', observedAt: '2026-12-20T00:00:00Z' }, POLICY),
    ).toThrow(/negative/i);
    expect(() =>
      validateEngagementSignal({ accountId: 'acct-1', metric: 'mrr_delta', value: Number.NaN, unit: 'usd', observedAt: '2026-12-20T00:00:00Z' }, POLICY),
    ).toThrow(/finite/i);
    expect(() =>
      validateEngagementSignal({ accountId: 'acct-1', metric: 'days_to_renewal', value: 30, unit: 'days', observedAt: '2027-01-05T00:00:00Z' }, POLICY),
    ).toThrow(/future/i);
  });

  it('handles exact boundary values for pct and staleAfterDays', () => {
    const exactStale = '2026-11-22T12:00:00Z'; // exactly 30 days before nowIso
    const oneDayPast = '2026-11-21T11:59:59Z'; // > 30 days
    const atBound = scoreAccountEngagement(
      'acct-1',
      [
        { accountId: 'acct-1', metric: 'activation_rate', value: 0, unit: 'pct', observedAt: exactStale },
        { accountId: 'acct-1', metric: 'weekly_active_ratio', value: 100, unit: 'pct', observedAt: oneDayPast },
      ],
      POLICY,
    );
    expect(atBound.staleSignals).toEqual(['weekly_active_ratio']);
    expect(atBound.score).toBeGreaterThanOrEqual(0);
    expect(atBound.score).toBeLessThanOrEqual(100);
  });

  it('wraps dependency fetcher failure cleanly with FETCH_FAILED error code', () => {
    const failingFetcher = () => {
      throw new Error('upstream telemetry timeout after 5000ms');
    };
    try {
      scoreAccountEngagement('acct-1', undefined, POLICY, failingFetcher);
      expect.fail('Expected EngagementSignalError');
    } catch (err) {
      expect(err).toBeInstanceOf(EngagementSignalError);
      expect((err as EngagementSignalError).code).toBe('FETCH_FAILED');
      expect((err as Error).message).toContain('timeout');
    }
  });

  it('preserves score bounds [0, 100] and monotonicity when activation rises (property)', () => {
    for (const act of [0, 20, 40, 60, 80, 100]) {
      const r = scoreAccountEngagement('acct-1', makeCleanSignals({ activation_rate: { value: act } }), POLICY);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(100);
    }
    const low = scoreAccountEngagement('acct-1', makeCleanSignals({ activation_rate: { value: 25 } }), POLICY);
    const high = scoreAccountEngagement('acct-1', makeCleanSignals({ activation_rate: { value: 95 } }), POLICY);
    expect(high.score).toBeGreaterThan(low.score);
  });

  it('refuses 8/8 bad inputs vs 0/8 for a naive permissive baseline', () => {
    const bench = runEngagementSignalBenchmark();
    expect(bench.totalBadInputs).toBe(8);
    expect(bench.naiveRefused).toBe(0);
    expect(bench.strictRefused).toBe(8);
    expect(bench.refusedCodes).toHaveLength(8);
  });
});
