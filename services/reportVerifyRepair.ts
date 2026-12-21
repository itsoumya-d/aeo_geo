/**
 * Data-driven Verify-and-Repair Loop for GOATAEO Reports.
 * Scores reports 0..100 against rubric.json, repairs strictly mechanical faults
 * (range clamping, empty containers, string/enum/date formatting) up to 3 ledgered
 * JSONL rounds, and escalates non-mechanical content gaps for human review.
 */

import rubricData from '../rubric.json';
import type { PageAnalysis, PlatformScore, Recommendation, Report, SeoAudit } from '../types';

export interface RubricCheckSpec {
  id: string;
  weight: number;
  threshold: number;
  repairable: boolean;
  description: string;
}

export interface RubricSpec {
  version: string;
  threshold: number;
  maxRounds: number;
  checks: RubricCheckSpec[];
}

export interface CheckOutcome {
  id: string;
  passed: boolean;
  weight: number;
  earned: number;
  repairable: boolean;
  reason?: string;
}

export interface HumanReviewItem {
  checkId: string;
  reason: string;
}

export interface VerifyResult {
  score: number;
  threshold: number;
  passed: boolean;
  checks: CheckOutcome[];
  repairableIssues: string[];
  humanReviewItems: HumanReviewItem[];
}

export interface RepairRoundEntry {
  round: number;
  timestamp: string;
  scoreBefore: number;
  scoreAfter: number;
  passed: boolean;
  appliedFixes: string[];
  humanReviewItems: HumanReviewItem[];
}

export interface RepairLoopResult {
  report: Report;
  initialScore: number;
  finalScore: number;
  passed: boolean;
  roundsRun: number;
  stoppedReason: 'already_passing' | 'passed' | 'no_mechanical_fixes' | 'max_rounds_reached';
  humanReviewItems: HumanReviewItem[];
  ledger: RepairRoundEntry[];
  ledgerJsonl: string;
}

export interface VerifyRepairEvalCase {
  id: string;
  expectPassAfterRepair: boolean;
  expectHumanReview: boolean;
  report: unknown;
}

export interface VerifyRepairSuiteResult {
  total: number;
  beforePassCount: number;
  afterPassCount: number;
  correctPredictions: number;
  results: Array<{
    id: string;
    beforeScore: number;
    afterScore: number;
    passedBefore: boolean;
    passedAfter: boolean;
    humanReviewCount: number;
    matchedExpectation: boolean;
  }>;
}

const VALID_IMPACTS = new Set<Recommendation['impact']>(['HIGH', 'MEDIUM', 'LOW']);
const VALID_STATUSES = new Set<NonNullable<Recommendation['status']>>(['OPEN', 'DONE', 'IGNORED']);
const HARD_MAX_ROUNDS = 3;

function isFiniteInBounds(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function clampScore(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function isIsoDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) && !Number.isNaN(Date.parse(value));
}

function isCleanStringArray(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') return false;
    const trimmed = item.trim();
    if (!trimmed || trimmed !== item || seen.has(trimmed)) return false;
    seen.add(trimmed);
  }
  return true;
}

function cloneJson<T>(input: T): T {
  return JSON.parse(JSON.stringify(input)) as T;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Loads and validates the data-driven rubric specification.
 */
export function loadRubric(customRubric?: RubricSpec): RubricSpec {
  const rubric = cloneJson(customRubric ?? (rubricData as RubricSpec));
  const totalWeight = rubric.checks.reduce((sum, check) => sum + check.weight, 0);
  if (totalWeight !== 100) {
    throw new Error(`Rubric weights must sum to 100, received ${totalWeight}`);
  }
  if (rubric.threshold < 0 || rubric.threshold > 100) {
    throw new Error(`Rubric threshold must be in 0..100, received ${rubric.threshold}`);
  }
  return rubric;
}

function evaluateSingleCheck(reportObj: Record<string, unknown>, check: RubricCheckSpec): { passed: boolean; reason?: string } {
  const seo = asRecord(reportObj.seoAudit);
  const platforms = Array.isArray(reportObj.platformScores) ? reportObj.platformScores : [];
  const pages = Array.isArray(reportObj.pages) ? reportObj.pages : [];

  switch (check.id) {
    case 'score_bounds': {
      const badScores: string[] = [];
      if (!isFiniteInBounds(reportObj.overallScore)) badScores.push('overallScore');
      if (!isFiniteInBounds(reportObj.brandConsistencyScore)) badScores.push('brandConsistencyScore');
      if (!isFiniteInBounds(seo.technicalHealth)) badScores.push('seoAudit.technicalHealth');
      platforms.forEach((p, idx) => {
        if (!isFiniteInBounds(asRecord(p).score)) badScores.push(`platformScores[${idx}].score`);
      });
      pages.forEach((page, idx) => {
        if (!isFiniteInBounds(asRecord(page).quoteLikelihood)) badScores.push(`pages[${idx}].quoteLikelihood`);
      });
      return badScores.length === 0 ? { passed: true } : { passed: false, reason: `Out-of-range scores: ${badScores.join(', ')}` };
    }

    case 'required_containers': {
      const issues: string[] = [];
      for (const field of ['platformScores', 'pages', 'searchQueries']) {
        if (!Array.isArray(reportObj[field])) issues.push(`${field} must be an array`);
      }
      if (!isCleanStringArray(reportObj.topicalDominance)) issues.push('topicalDominance needs trimmed unique strings');
      if (!isCleanStringArray(reportObj.keywords)) issues.push('keywords needs trimmed unique strings');
      if (!isCleanStringArray(seo.implemented)) issues.push('seoAudit.implemented needs trimmed unique strings');
      if (!isCleanStringArray(seo.missing)) issues.push('seoAudit.missing needs trimmed unique strings');
      return issues.length === 0 ? { passed: true } : { passed: false, reason: issues.join('; ') };
    }

    case 'enum_and_format': {
      const issues: string[] = [];
      if (reportObj.createdAt !== undefined) {
        if (typeof reportObj.createdAt !== 'string' || !isIsoDateString(reportObj.createdAt)) {
          issues.push('createdAt is not valid ISO-8601');
        }
      }
      pages.forEach((page, pIdx) => {
        const pageObj = asRecord(page);
        if (typeof pageObj.url === 'string' && pageObj.url !== pageObj.url.trim()) {
          issues.push(`pages[${pIdx}].url has leading/trailing spaces`);
        }
        const recs = Array.isArray(pageObj.recommendations) ? pageObj.recommendations : [];
        recs.forEach((rec, rIdx) => {
          const recObj = asRecord(rec);
          if (!VALID_IMPACTS.has(recObj.impact as Recommendation['impact'])) {
            issues.push(`pages[${pIdx}].recommendations[${rIdx}].impact invalid`);
          }
          if (!VALID_IMPACTS.has(recObj.effort as Recommendation['effort'])) {
            issues.push(`pages[${pIdx}].recommendations[${rIdx}].effort invalid`);
          }
          if (recObj.status !== undefined && !VALID_STATUSES.has(recObj.status as NonNullable<Recommendation['status']>)) {
            issues.push(`pages[${pIdx}].recommendations[${rIdx}].status invalid`);
          }
        });
      });
      return issues.length === 0 ? { passed: true } : { passed: false, reason: issues.join('; ') };
    }

    case 'platform_coverage': {
      if (platforms.length === 0) {
        return { passed: false, reason: 'platformScores is empty; requires genuine model/platform assessment' };
      }
      const missingReasoning = platforms.some((p) => {
        const r = asRecord(p).reasoning;
        return typeof r !== 'string' || r.trim().length < 5;
      });
      return missingReasoning
        ? { passed: false, reason: 'One or more platformScores entries lack reasoning text' }
        : { passed: true };
    }

    case 'page_findings_present': {
      if (pages.length === 0) {
        return { passed: false, reason: 'pages array is empty; no audited URLs available' };
      }
      const invalidPage = pages.some((page) => {
        const pageObj = asRecord(page);
        const urlOk = typeof pageObj.url === 'string' && /^https?:\/\/\S+$/i.test(pageObj.url.trim());
        const understandingOk = typeof pageObj.aiUnderstanding === 'string' && pageObj.aiUnderstanding.trim().length >= 5;
        return !urlOk || !understandingOk;
      });
      return invalidPage
        ? { passed: false, reason: 'One or more pages lack a valid HTTP(S) URL or aiUnderstanding summary' }
        : { passed: true };
    }

    case 'narrative_consistency': {
      const analysisOk = typeof reportObj.consistencyAnalysis === 'string' && reportObj.consistencyAnalysis.trim().length >= 10;
      const implementedLen = Array.isArray(seo.implemented) ? seo.implemented.length : 0;
      const missingLen = Array.isArray(seo.missing) ? seo.missing.length : 0;
      if (!analysisOk) {
        return { passed: false, reason: 'consistencyAnalysis narrative is missing or too short' };
      }
      if (implementedLen + missingLen === 0) {
        return { passed: false, reason: 'seoAudit contains neither implemented nor missing items' };
      }
      return { passed: true };
    }

    default:
      return { passed: false, reason: `Unknown rubric check: ${check.id}` };
  }
}

/**
 * Scores a Report output from 0 to 100 against the rubric and separates
 * repairable mechanical faults from faults requiring human review.
 */
export function verifyReport(input: unknown, customRubric?: RubricSpec): VerifyResult {
  const rubric = loadRubric(customRubric);
  const reportObj = asRecord(input);
  const checks: CheckOutcome[] = [];
  const repairableIssues: string[] = [];
  const humanReviewItems: HumanReviewItem[] = [];
  let score = 0;

  for (const check of rubric.checks) {
    const outcome = evaluateSingleCheck(reportObj, check);
    const earned = outcome.passed ? check.weight : 0;
    score += earned;
    checks.push({
      id: check.id,
      passed: outcome.passed,
      weight: check.weight,
      earned,
      repairable: check.repairable,
      reason: outcome.reason,
    });
    if (!outcome.passed && outcome.reason) {
      if (check.repairable) {
        repairableIssues.push(`${check.id}: ${outcome.reason}`);
      } else {
        humanReviewItems.push({ checkId: check.id, reason: outcome.reason });
      }
    }
  }

  return {
    score,
    threshold: rubric.threshold,
    passed: score >= rubric.threshold,
    checks,
    repairableIssues,
    humanReviewItems,
  };
}

function normalizeStringList(
  container: Record<string, unknown>,
  key: string,
  label: string,
  fixes: string[],
): string[] {
  const raw = container[key];
  if (!Array.isArray(raw)) {
    fixes.push(`initialized ${label} = []`);
    return [];
  }
  const next: string[] = [];
  const seen = new Set<string>();
  let changed = false;
  for (const item of raw) {
    if (typeof item !== 'string') {
      changed = true;
      continue;
    }
    const trimmed = item.trim();
    if (!trimmed) {
      changed = true;
      continue;
    }
    if (trimmed !== item) changed = true;
    if (seen.has(trimmed)) {
      changed = true;
      continue;
    }
    seen.add(trimmed);
    next.push(trimmed);
  }
  if (changed) {
    fixes.push(`normalized string list ${label}`);
  }
  return next;
}

function repairNumericField(
  obj: Record<string, unknown>,
  key: string,
  label: string,
  fixes: string[],
): void {
  const val = obj[key];
  if (typeof val === 'number' && Number.isFinite(val) && (val < 0 || val > 100)) {
    const clamped = clampScore(val);
    obj[key] = clamped;
    fixes.push(`clamped ${label} ${val} -> ${clamped}`);
  }
}

/**
 * Applies strictly mechanical repairs (clamping scores, initializing missing array
 * containers, trimming/deduping string lists, normalizing enum case and ISO dates).
 * Never guesses missing prose, platform evaluations, or missing page analyses.
 */
export function repairReportOnce(input: unknown): { report: Report; appliedFixes: string[] } {
  const cloned = cloneJson(asRecord(input));
  const fixes: string[] = [];

  for (const arrField of ['platformScores', 'pages', 'searchQueries']) {
    if (!Array.isArray(cloned[arrField])) {
      cloned[arrField] = [];
      fixes.push(`initialized ${arrField} = []`);
    }
  }
  cloned.topicalDominance = normalizeStringList(cloned, 'topicalDominance', 'topicalDominance', fixes);
  cloned.keywords = normalizeStringList(cloned, 'keywords', 'keywords', fixes);

  if (!cloned.seoAudit || typeof cloned.seoAudit !== 'object' || Array.isArray(cloned.seoAudit)) {
    cloned.seoAudit = { implemented: [], missing: [], technicalHealth: 0 };
    fixes.push('initialized seoAudit defaults');
  }
  const seo = cloned.seoAudit as Record<string, unknown>;
  seo.implemented = normalizeStringList(seo, 'implemented', 'seoAudit.implemented', fixes);
  seo.missing = normalizeStringList(seo, 'missing', 'seoAudit.missing', fixes);

  repairNumericField(cloned, 'overallScore', 'overallScore', fixes);
  repairNumericField(cloned, 'brandConsistencyScore', 'brandConsistencyScore', fixes);
  repairNumericField(seo, 'technicalHealth', 'seoAudit.technicalHealth', fixes);

  if (typeof cloned.createdAt === 'string' && !isIsoDateString(cloned.createdAt)) {
    const parsed = Date.parse(cloned.createdAt);
    if (!Number.isNaN(parsed)) {
      cloned.createdAt = new Date(parsed).toISOString();
      fixes.push('normalized createdAt to ISO-8601');
    }
  }

  const platforms = cloned.platformScores as unknown[];
  platforms.forEach((entry, idx) => {
    const pObj = asRecord(entry);
    repairNumericField(pObj, 'score', `platformScores[${idx}].score`, fixes);
  });

  const pages = cloned.pages as unknown[];
  pages.forEach((page, pIdx) => {
    const pageObj = asRecord(page);
    if (typeof pageObj.url === 'string' && pageObj.url.trim() !== pageObj.url) {
      pageObj.url = pageObj.url.trim();
      fixes.push(`trimmed pages[${pIdx}].url`);
    }
    repairNumericField(pageObj, 'quoteLikelihood', `pages[${pIdx}].quoteLikelihood`, fixes);

    const recs = Array.isArray(pageObj.recommendations) ? pageObj.recommendations : [];
    recs.forEach((rec, rIdx) => {
      const recObj = asRecord(rec);
      for (const enumKey of ['impact', 'effort'] as const) {
        if (typeof recObj[enumKey] === 'string') {
          const upper = recObj[enumKey].trim().toUpperCase();
          if (VALID_IMPACTS.has(upper as Recommendation['impact']) && recObj[enumKey] !== upper) {
            recObj[enumKey] = upper;
            fixes.push(`normalized pages[${pIdx}].recommendations[${rIdx}].${enumKey}`);
          }
        }
      }
      if (typeof recObj.status === 'string') {
        const upperStatus = recObj.status.trim().toUpperCase();
        if (VALID_STATUSES.has(upperStatus as NonNullable<Recommendation['status']>) && recObj.status !== upperStatus) {
          recObj.status = upperStatus;
          fixes.push(`normalized pages[${pIdx}].recommendations[${rIdx}].status`);
        }
      }
    });
  });

  return {
    report: cloned as unknown as Report,
    appliedFixes: fixes,
  };
}

/**
 * Runs verify -> repair -> verify up to 3 rounds, emits one JSONL line per round,
 * and leaves non-mechanical faults untouched in humanReviewItems.
 */
export function repairReportLoop(
  input: unknown,
  options: {
    maxRounds?: number;
    rubric?: RubricSpec;
    onLedgerLine?: (line: string, entry: RepairRoundEntry) => void;
    now?: () => string;
  } = {},
): RepairLoopResult {
  const rubric = loadRubric(options.rubric);
  const requestedRounds = options.maxRounds ?? rubric.maxRounds;
  const maxRounds = Math.min(Math.max(1, Math.floor(requestedRounds)), HARD_MAX_ROUNDS);
  const now = options.now ?? (() => new Date().toISOString());

  let current = cloneJson(asRecord(input)) as unknown as Report;
  const initialVerify = verifyReport(current, rubric);
  const ledger: RepairRoundEntry[] = [];
  const ledgerLines: string[] = [];

  const emitRound = (entry: RepairRoundEntry): void => {
    ledger.push(entry);
    const line = JSON.stringify(entry);
    ledgerLines.push(line);
    options.onLedgerLine?.(line, entry);
  };

  if (initialVerify.passed) {
    emitRound({
      round: 1,
      timestamp: now(),
      scoreBefore: initialVerify.score,
      scoreAfter: initialVerify.score,
      passed: true,
      appliedFixes: [],
      humanReviewItems: initialVerify.humanReviewItems,
    });
    return {
      report: current,
      initialScore: initialVerify.score,
      finalScore: initialVerify.score,
      passed: true,
      roundsRun: 1,
      stoppedReason: 'already_passing',
      humanReviewItems: initialVerify.humanReviewItems,
      ledger,
      ledgerJsonl: ledgerLines.join('\n'),
    };
  }

  let latestVerify = initialVerify;
  let stoppedReason: RepairLoopResult['stoppedReason'] = 'max_rounds_reached';

  for (let round = 1; round <= maxRounds; round++) {
    const beforeScore = latestVerify.score;
    const { report: nextReport, appliedFixes } = repairReportOnce(current);
    current = nextReport;
    latestVerify = verifyReport(current, rubric);

    emitRound({
      round,
      timestamp: now(),
      scoreBefore: beforeScore,
      scoreAfter: latestVerify.score,
      passed: latestVerify.passed,
      appliedFixes,
      humanReviewItems: latestVerify.humanReviewItems,
    });

    if (latestVerify.passed) {
      stoppedReason = 'passed';
      break;
    }
    if (appliedFixes.length === 0) {
      stoppedReason = 'no_mechanical_fixes';
      break;
    }
  }

  return {
    report: current,
    initialScore: initialVerify.score,
    finalScore: latestVerify.score,
    passed: latestVerify.passed,
    roundsRun: ledger.length,
    stoppedReason,
    humanReviewItems: latestVerify.humanReviewItems,
    ledger,
    ledgerJsonl: ledgerLines.join('\n'),
  };
}

/**
 * Evaluates a fixed suite of labeled report fixtures before and after repair.
 */
export function evaluateVerifyRepairSuite(cases: VerifyRepairEvalCase[], customRubric?: RubricSpec): VerifyRepairSuiteResult {
  const rubric = loadRubric(customRubric);
  let beforePassCount = 0;
  let afterPassCount = 0;
  let correctPredictions = 0;

  const results = cases.map((item) => {
    const before = verifyReport(item.report, rubric);
    const loop = repairReportLoop(item.report, { rubric });
    if (before.passed) beforePassCount += 1;
    if (loop.passed) afterPassCount += 1;

    const matchedExpectation =
      loop.passed === item.expectPassAfterRepair &&
      (loop.humanReviewItems.length > 0) === item.expectHumanReview;
    if (matchedExpectation) correctPredictions += 1;

    return {
      id: item.id,
      beforeScore: before.score,
      afterScore: loop.finalScore,
      passedBefore: before.passed,
      passedAfter: loop.passed,
      humanReviewCount: loop.humanReviewItems.length,
      matchedExpectation,
    };
  });

  return {
    total: cases.length,
    beforePassCount,
    afterPassCount,
    correctPredictions,
    results,
  };
}
