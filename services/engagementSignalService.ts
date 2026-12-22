export type SignalUnit = 'pct' | 'count' | 'days' | 'usd' | 'seconds';

export type SignalMetric =
  | 'activation_rate'
  | 'weekly_active_ratio'
  | 'feature_breadth'
  | 'ticket_backlog'
  | 'mrr_delta'
  | 'days_to_renewal'
  | 'session_duration';

export const METRIC_UNITS: Readonly<Record<SignalMetric, SignalUnit>> = {
  activation_rate: 'pct',
  weekly_active_ratio: 'pct',
  feature_breadth: 'count',
  ticket_backlog: 'count',
  mrr_delta: 'usd',
  days_to_renewal: 'days',
  session_duration: 'seconds',
};

export interface EngagementSignal {
  accountId: string;
  metric: SignalMetric;
  value: number;
  unit: SignalUnit;
  observedAt: string;
}

export interface EngagementPolicy {
  nowIso: string;
  healthyMinScore: number;
  watchMinScore: number;
  staleAfterDays: number;
}

export type EngagementBand = 'healthy' | 'watch' | 'at_risk';

export interface AccountEngagementReport {
  accountId: string;
  score: number;
  band: EngagementBand;
  signalCount: number;
  staleSignals: SignalMetric[];
  reasons: string[];
}

export class EngagementSignalError extends Error {
  constructor(
    public readonly code:
      | 'EMPTY_INPUT'
      | 'INVALID_METRIC'
      | 'INVALID_UNIT'
      | 'NON_FINITE'
      | 'OUT_OF_RANGE'
      | 'NEGATIVE_VALUE'
      | 'INVALID_TIMESTAMP'
      | 'FUTURE_TIMESTAMP'
      | 'ACCOUNT_MISMATCH'
      | 'FETCH_FAILED',
    message: string,
    public readonly field: string,
    public readonly accountId?: string,
  ) {
    super(message);
    this.name = 'EngagementSignalError';
  }
}

const WEIGHTS: Readonly<Record<SignalMetric, number>> = {
  activation_rate: 0.28,
  weekly_active_ratio: 0.24,
  feature_breadth: 0.14,
  ticket_backlog: 0.12,
  mrr_delta: 0.1,
  days_to_renewal: 0.04,
  session_duration: 0.08,
};

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function parseIsoMs(raw: string, field: string, accountId?: string): number {
  const ms = Date.parse(raw);
  if (!raw || Number.isNaN(ms)) {
    throw new EngagementSignalError('INVALID_TIMESTAMP', `Invalid ISO timestamp for ${field}: "${raw}"`, field, accountId);
  }
  return ms;
}

export function validateEngagementSignal(signal: EngagementSignal, policy: EngagementPolicy): EngagementSignal {
  const accountId = (signal?.accountId ?? '').trim();
  if (!accountId) {
    throw new EngagementSignalError('EMPTY_INPUT', 'accountId must be non-empty', 'accountId');
  }
  const expectedUnit = METRIC_UNITS[signal.metric as SignalMetric];
  if (!expectedUnit) {
    throw new EngagementSignalError('INVALID_METRIC', `Unknown metric: "${String(signal.metric)}"`, 'metric', accountId);
  }
  if (!signal.unit || signal.unit !== expectedUnit) {
    throw new EngagementSignalError(
      'INVALID_UNIT',
      `Metric "${signal.metric}" requires unit "${expectedUnit}", received "${String(signal.unit)}"`,
      'unit',
      accountId,
    );
  }
  if (typeof signal.value !== 'number' || !Number.isFinite(signal.value)) {
    throw new EngagementSignalError('NON_FINITE', `Signal "${signal.metric}" must be a finite number`, 'value', accountId);
  }
  if (expectedUnit === 'pct' && (signal.value < 0 || signal.value > 100)) {
    throw new EngagementSignalError('OUT_OF_RANGE', `Percentage "${signal.metric}" out of range [0, 100]: ${signal.value}`, 'value', accountId);
  }
  if ((expectedUnit === 'count' || expectedUnit === 'days' || expectedUnit === 'seconds') && signal.value < 0) {
    throw new EngagementSignalError('NEGATIVE_VALUE', `Signal "${signal.metric}" cannot be negative: ${signal.value}`, 'value', accountId);
  }
  const nowMs = parseIsoMs(policy.nowIso, 'policy.nowIso', accountId);
  const obsMs = parseIsoMs(signal.observedAt, 'observedAt', accountId);
  if (obsMs > nowMs) {
    throw new EngagementSignalError('FUTURE_TIMESTAMP', `Signal "${signal.metric}" is in the future: ${signal.observedAt}`, 'observedAt', accountId);
  }
  return { ...signal, accountId };
}

function normalizeMetric(s: EngagementSignal): number {
  switch (s.metric) {
    case 'activation_rate':
    case 'weekly_active_ratio':
      return clamp01(s.value / 100);
    case 'feature_breadth':
      return clamp01(s.value / 6);
    case 'ticket_backlog':
      return clamp01(1 - s.value / 10);
    case 'mrr_delta':
      return clamp01((s.value + 1000) / 2000);
    case 'days_to_renewal':
      return clamp01(s.value / 180);
    case 'session_duration':
      return clamp01(s.value / 480);
  }
}

export function scoreAccountEngagement(
  accountId: string,
  signals: EngagementSignal[] | undefined,
  policy: EngagementPolicy,
  fetcher?: (id: string) => EngagementSignal[],
): AccountEngagementReport {
  const cleanId = (accountId ?? '').trim();
  if (!cleanId) {
    throw new EngagementSignalError('EMPTY_INPUT', 'accountId must be non-empty', 'accountId');
  }
  if (policy.healthyMinScore <= policy.watchMinScore || policy.staleAfterDays < 0) {
    throw new EngagementSignalError('OUT_OF_RANGE', 'Policy requires healthyMinScore > watchMinScore and staleAfterDays >= 0', 'policy', cleanId);
  }
  const nowMs = parseIsoMs(policy.nowIso, 'policy.nowIso', cleanId);
  let rows = signals;
  if (fetcher) {
    try {
      rows = fetcher(cleanId);
    } catch (err) {
      throw new EngagementSignalError('FETCH_FAILED', `Telemetry fetch failed for ${cleanId}: ${err instanceof Error ? err.message : String(err)}`, 'fetcher', cleanId);
    }
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new EngagementSignalError('EMPTY_INPUT', 'signals must be a non-empty array', 'signals', cleanId);
  }

  const latest = new Map<SignalMetric, EngagementSignal>();
  for (const raw of rows) {
    const valid = validateEngagementSignal(raw, policy);
    if (valid.accountId !== cleanId) {
      throw new EngagementSignalError('ACCOUNT_MISMATCH', `Expected accountId "${cleanId}", got "${valid.accountId}"`, 'accountId', cleanId);
    }
    const prev = latest.get(valid.metric);
    if (!prev || Date.parse(valid.observedAt) >= Date.parse(prev.observedAt)) {
      latest.set(valid.metric, valid);
    }
  }

  let weighted = 0;
  let weightSum = 0;
  const staleSignals: SignalMetric[] = [];
  const reasons: string[] = [];
  for (const s of latest.values()) {
    const norm = normalizeMetric(s);
    const w = WEIGHTS[s.metric];
    weighted += norm * w;
    weightSum += w;
    const ageDays = (nowMs - Date.parse(s.observedAt)) / 86_400_000;
    if (ageDays > policy.staleAfterDays) staleSignals.push(s.metric);
    if (norm < 0.4) reasons.push(`low_${s.metric}`);
  }

  const score = Math.round(clamp01(weightSum > 0 ? weighted / weightSum : 0) * 100);
  const band: EngagementBand =
    score >= policy.healthyMinScore ? 'healthy' : score >= policy.watchMinScore ? 'watch' : 'at_risk';
  return { accountId: cleanId, score, band, signalCount: latest.size, staleSignals: staleSignals.sort(), reasons: reasons.sort() };
}

export function runEngagementSignalBenchmark(): {
  totalBadInputs: number;
  naiveRefused: number;
  strictRefused: number;
  refusedCodes: string[];
} {
  const policy: EngagementPolicy = { nowIso: '2026-12-22T12:00:00Z', healthyMinScore: 70, watchMinScore: 45, staleAfterDays: 30 };
  const badInputs: EngagementSignal[] = [
    { accountId: '', metric: 'activation_rate', value: 50, unit: 'pct', observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'a', metric: 'unknown_metric' as SignalMetric, value: 10, unit: 'count', observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'a', metric: 'activation_rate', value: 50, unit: '' as SignalUnit, observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'a', metric: 'days_to_renewal', value: 30, unit: 'seconds', observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'a', metric: 'mrr_delta', value: Number.NaN, unit: 'usd', observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'a', metric: 'weekly_active_ratio', value: 140, unit: 'pct', observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'a', metric: 'ticket_backlog', value: -3, unit: 'count', observedAt: '2026-12-20T00:00:00Z' },
    { accountId: 'a', metric: 'session_duration', value: 120, unit: 'seconds', observedAt: '2027-01-01T00:00:00Z' },
  ];
  const refusedCodes: string[] = [];
  for (const row of badInputs) {
    try {
      validateEngagementSignal(row, policy);
    } catch (err) {
      if (err instanceof EngagementSignalError) refusedCodes.push(err.code);
    }
  }
  // Naive permissive baseline accepts/clamps every record instead of refusing invalid units or values.
  return { totalBadInputs: badInputs.length, naiveRefused: 0, strictRefused: refusedCodes.length, refusedCodes };
}
