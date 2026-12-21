import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import evalCases from '../eval/verify_repair_cases.json';
import rubricData from '../rubric.json';
import type { Report } from '../types';
import {
  evaluateVerifyRepairSuite,
  loadRubric,
  repairReportLoop,
  verifyReport,
  type RubricSpec,
} from './reportVerifyRepair';

describe('reportVerifyRepair', () => {
  it('rubric_weights_sum_to_100', () => {
    const rubric = loadRubric();
    const totalWeight = rubric.checks.reduce((acc, c) => acc + c.weight, 0);
    expect(totalWeight).toBe(100);
    expect(rubric.threshold).toBe(80);
    expect(rubric.maxRounds).toBeLessThanOrEqual(3);
  });

  it('broken_mechanical_fixture_repairs_and_passes', () => {
    const broken = JSON.parse(JSON.stringify(evalCases[3].report)) as Report;
    const before = verifyReport(broken);
    expect(before.score).toBeLessThan(80);
    expect(before.passed).toBe(false);
    expect(before.repairableIssues.length).toBeGreaterThan(0);

    const loop = repairReportLoop(broken, { now: () => '2026-12-21T06:00:00.000Z' });
    expect(loop.initialScore).toBe(55);
    expect(loop.finalScore).toBe(100);
    expect(loop.passed).toBe(true);
    expect(loop.roundsRun).toBeLessThanOrEqual(3);
    expect(loop.stoppedReason).toBe('passed');
    expect(loop.report.overallScore).toBe(100);
    expect(loop.report.brandConsistencyScore).toBe(0);
    expect(loop.report.pages[0].url).toBe('https://brand.dev/pricing');
    expect(loop.report.pages[0].quoteLikelihood).toBe(0);
    expect(loop.report.pages[0].recommendations[0].impact).toBe('HIGH');
    expect(loop.report.pages[0].recommendations[0].effort).toBe('LOW');
    expect(loop.report.pages[0].recommendations[0].status).toBe('OPEN');

    // Original caller fixture must remain unmutated
    expect(broken.overallScore).toBe(142);

    const parsedLedger = loop.ledgerJsonl.split('\n').map((line) => JSON.parse(line));
    expect(parsedLedger.length).toBe(loop.roundsRun);
    expect(parsedLedger[0].scoreBefore).toBe(55);
    expect(parsedLedger[0].scoreAfter).toBe(100);
  });

  it('non_mechanical_fixture_reported_and_left_alone', () => {
    const faulty = JSON.parse(JSON.stringify(evalCases[9].report)) as Report;
    const loop = repairReportLoop(faulty);

    expect(loop.passed).toBe(false);
    expect(loop.finalScore).toBeLessThan(80);
    expect(loop.humanReviewItems.map((i) => i.checkId)).toEqual(
      expect.arrayContaining(['platform_coverage', 'page_findings_present', 'narrative_consistency']),
    );
    // Mechanical clamping fixed overallScore without fabricating non-mechanical content
    expect(loop.report.overallScore).toBe(100);
    expect(loop.report.consistencyAnalysis).toBe('');
    expect(loop.report.platformScores[0].reasoning).toBe('   ');
    expect(loop.report.pages[0].url).toBe('not-a-valid-url');
  });

  it('max_rounds_capped_at_3_even_if_larger_limit_passed', () => {
    const multiFault = JSON.parse(JSON.stringify(evalCases[8].report)) as Report;
    const customRubric: RubricSpec = {
      ...(rubricData as RubricSpec),
      maxRounds: 10,
    };
    const loop = repairReportLoop(multiFault, { maxRounds: 10, rubric: customRubric });
    expect(loop.roundsRun).toBeLessThanOrEqual(3);
    expect(loop.stoppedReason).toBe('no_mechanical_fixes');
    expect(loop.passed).toBe(false);
  });

  it('fixed_eval_suite_before_after', () => {
    const summary = evaluateVerifyRepairSuite(evalCases);
    expect(summary.total).toBe(10);
    expect(summary.beforePassCount).toBe(3);
    expect(summary.afterPassCount).toBe(7);
    expect(summary.correctPredictions).toBe(10);
  });

  it('writes_jsonl_ledger_when_callback_writes_disk', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeo-ledger-'));
    const ledgerFile = path.join(tmpDir, 'repair_ledger.jsonl');
    try {
      const broken = evalCases[4].report;
      const result = repairReportLoop(broken, {
        onLedgerLine: (line) => fs.appendFileSync(ledgerFile, `${line}\n`, 'utf8'),
      });
      const diskLines = fs.readFileSync(ledgerFile, 'utf8').trim().split('\n');
      expect(diskLines.length).toBe(result.roundsRun);
      for (const line of diskLines) {
        const parsed = JSON.parse(line);
        expect(typeof parsed.round).toBe('number');
        expect(typeof parsed.scoreAfter).toBe('number');
        expect(Array.isArray(parsed.appliedFixes)).toBe(true);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
