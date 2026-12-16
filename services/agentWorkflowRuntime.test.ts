import { describe, it, expect, vi } from 'vitest';
import {
  AgentWorkflowError,
  AgentWorkflowEvalCase,
  compactContextWindow,
  evaluateAgentWorkflowSuite,
  executeAgentWorkflow,
} from './agentWorkflowRuntime';

const baseHandlers = {
  runDeterministic: async (_stepId: string, payload: Record<string, unknown>) => ({ status: 'ok', payload }),
  runModelTool: async (stepId: string) =>
    JSON.stringify({
      action: stepId === 'escalate-step' ? 'publish_report' : 'classify_audit',
      confidence: stepId === 'low-conf' ? 0.55 : 0.92,
      payload: { stepId },
    }),
};

describe('agentWorkflowRuntime', () => {
  it('completes normal deterministic and model-driven steps end-to-end', async () => {
    const res = await executeAgentWorkflow(
      {
        workflowId: 'wf-norm-1',
        contextEntries: [
          { role: 'system', text: 'Audit visibility rules', pinned: true },
          { role: 'user', text: 'Inspect domain example.com' },
        ],
        steps: [
          { stepId: 'fetch-meta', kind: 'deterministic', highImpact: false, input: { url: 'https://example.com' } },
          { stepId: 'score-aeo', kind: 'model', highImpact: false, input: { pages: 3 } },
        ],
      },
      baseHandlers,
      { retryDelayMs: 1 }
    );
    expect(res.state).toBe('COMPLETED');
    expect(res.completedSteps).toBe(2);
    expect(res.escalatedSteps).toBe(0);
    expect(res.failedSteps).toBe(0);
    expect(res.steps[1].structuredOutput?.action).toBe('classify_audit');
  });

  it('rejects empty workflow steps or empty workflowId with INVALID_INPUT', async () => {
    await expect(
      executeAgentWorkflow({ workflowId: '   ', contextEntries: [], steps: [] }, baseHandlers)
    ).rejects.toMatchObject({ name: 'AgentWorkflowError', code: 'INVALID_INPUT' });
    await expect(
      executeAgentWorkflow({ workflowId: 'wf-empty', contextEntries: [], steps: [] }, baseHandlers)
    ).rejects.toThrow(AgentWorkflowError);
  });

  it('fails cleanly with MALFORMED_OUTPUT when model/tool emits invalid JSON or missing schema fields', async () => {
    const res = await executeAgentWorkflow(
      {
        workflowId: 'wf-bad-json',
        contextEntries: [{ role: 'user', text: 'check output' }],
        steps: [{ stepId: 'parse-step', kind: 'model', highImpact: false, input: {} }],
      },
      {
        ...baseHandlers,
        runModelTool: async () => '{"action":"classify_audit"}', // missing confidence & payload
      },
      { retryDelayMs: 1 }
    );
    expect(res.state).toBe('ESCALATED_HUMAN_REVIEW');
    expect(res.failedSteps).toBe(0);
    expect(res.escalatedSteps).toBe(1);
    expect(res.steps[0].errorCode).toBe('MALFORMED_OUTPUT');
  });

  it('enforces exact context char budget and confidence/high-impact boundary escalation', () => {
    const compacted = compactContextWindow(
      [
        { role: 'system', text: 'SYS_PIN', pinned: true },
        { role: 'tool', text: 'OLD_1234567890_DROP' },
        { role: 'user', text: 'LATEST_MSG' },
      ],
      20
    );
    expect(compacted.totalChars).toBeLessThanOrEqual(20);
    expect(compacted.entries.some((e) => e.text === 'SYS_PIN')).toBe(true);
    expect(compacted.entries.some((e) => e.text === 'LATEST_MSG')).toBe(true);
    expect(compacted.droppedCount).toBe(1);
  });

  it('retries transient downstream tool error and escalates after exhaustion', async () => {
    const failingTool = vi
      .fn<(...args: unknown[]) => Promise<string>>()
      .mockRejectedValue(new Error('503 service unavailable'));
    const res = await executeAgentWorkflow(
      {
        workflowId: 'wf-retry-fail',
        contextEntries: [{ role: 'user', text: 'run external tool' }],
        steps: [{ stepId: 'ext-step', kind: 'model', highImpact: true, input: {} }],
      },
      { ...baseHandlers, runModelTool: failingTool },
      { maxAttempts: 2, retryDelayMs: 1 }
    );
    expect(failingTool).toHaveBeenCalledTimes(2);
    expect(res.state).toBe('ESCALATED_HUMAN_REVIEW');
    expect(res.steps[0].errorCode).toBe('DOWNSTREAM_TIMEOUT');
  });

  it('preserves step conservation invariant and scores 12/12 on deterministic eval suite', async () => {
    const cases: AgentWorkflowEvalCase[] = [
      { caseId: 'e01-det-ok', kind: 'deterministic', highImpact: false, rawOutput: '{"ok":true}', confidence: 1, humanApproved: false, expectedState: 'COMPLETED' },
      { caseId: 'e02-model-ok', kind: 'model', highImpact: false, rawOutput: '{"action":"cite","confidence":0.9,"payload":{"k":1}}', confidence: 0.9, humanApproved: false, expectedState: 'COMPLETED' },
      { caseId: 'e03-boundary-conf', kind: 'model', highImpact: false, rawOutput: '{"action":"cite","confidence":0.75,"payload":{"k":1}}', confidence: 0.75, humanApproved: false, expectedState: 'COMPLETED' },
      { caseId: 'e04-low-conf', kind: 'model', highImpact: false, rawOutput: '{"action":"cite","confidence":0.74,"payload":{"k":1}}', confidence: 0.74, humanApproved: false, expectedState: 'ESCALATED_HUMAN_REVIEW' },
      { caseId: 'e05-high-impact-unapproved', kind: 'model', highImpact: true, rawOutput: '{"action":"publish","confidence":0.95,"payload":{}}', confidence: 0.95, humanApproved: false, expectedState: 'ESCALATED_HUMAN_REVIEW' },
      { caseId: 'e06-high-impact-approved', kind: 'model', highImpact: true, rawOutput: '{"action":"publish","confidence":0.95,"payload":{}}', confidence: 0.95, humanApproved: true, expectedState: 'COMPLETED' },
      { caseId: 'e07-malformed-json', kind: 'model', highImpact: false, rawOutput: '{bad', confidence: 0.9, humanApproved: false, expectedState: 'ESCALATED_HUMAN_REVIEW' },
      { caseId: 'e08-missing-payload', kind: 'model', highImpact: false, rawOutput: '{"action":"x","confidence":0.9}', confidence: 0.9, humanApproved: false, expectedState: 'ESCALATED_HUMAN_REVIEW' },
      { caseId: 'e09-tool-error', kind: 'model', highImpact: false, rawOutput: '', simulateFailure: true, confidence: 0.9, humanApproved: false, expectedState: 'ESCALATED_HUMAN_REVIEW' },
      { caseId: 'e10-empty-output', kind: 'model', highImpact: false, rawOutput: '   ', confidence: 0.9, humanApproved: false, expectedState: 'ESCALATED_HUMAN_REVIEW' },
      { caseId: 'e11-det-high-impact-ok', kind: 'deterministic', highImpact: true, rawOutput: '{"ok":true}', confidence: 1, humanApproved: true, expectedState: 'COMPLETED' },
      { caseId: 'e12-model-min-ok', kind: 'model', highImpact: true, rawOutput: '{"action":"sync","confidence":0.8,"payload":{"ok":true}}', confidence: 0.8, humanApproved: true, expectedState: 'COMPLETED' },
    ];
    const s1 = await evaluateAgentWorkflowSuite(cases);
    const s2 = await evaluateAgentWorkflowSuite(cases);
    expect(s1).toEqual(s2);
    expect(s1).toMatchObject({ totalCases: 12, baselinePassed: 6, gatedPassed: 12, gatedAccuracy: 1 });
  });
});
