/**
 * Production agent workflow runtime reusing retryHelper for deterministic/model routing,
 * context-window compaction, strict structured-output validation, and human-review escalation.
 */

import { withRetry } from './retryHelper';

export type WorkflowState = 'COMPLETED' | 'ESCALATED_HUMAN_REVIEW' | 'FAILED';
export type StepErrorCode = 'INVALID_INPUT' | 'MALFORMED_OUTPUT' | 'LOW_CONFIDENCE' | 'HUMAN_APPROVAL_REQUIRED' | 'DOWNSTREAM_TIMEOUT';

export class AgentWorkflowError extends Error {
  readonly code: StepErrorCode;
  constructor(code: StepErrorCode, message: string) {
    super(message);
    this.name = 'AgentWorkflowError';
    this.code = code;
  }
}

export interface ContextEntry { role: 'system' | 'user' | 'tool'; text: string; pinned?: boolean; }
export interface CompactedContext { entries: ContextEntry[]; totalChars: number; droppedCount: number; }
export interface WorkflowStepSpec {
  stepId: string;
  kind: 'deterministic' | 'model';
  highImpact: boolean;
  humanApproved?: boolean;
  input: Record<string, unknown>;
}
export interface AgentWorkflowSpec { workflowId: string; contextEntries: ContextEntry[]; steps: WorkflowStepSpec[]; }
export interface StructuredAgentOutput { action: string; confidence: number; payload: Record<string, unknown>; }
export interface WorkflowStepOutcome {
  stepId: string;
  state: WorkflowState;
  errorCode?: StepErrorCode;
  structuredOutput?: StructuredAgentOutput;
}
export interface AgentWorkflowResult {
  workflowId: string;
  state: WorkflowState;
  compactedContext: CompactedContext;
  completedSteps: number;
  escalatedSteps: number;
  failedSteps: number;
  steps: WorkflowStepOutcome[];
}
export interface WorkflowHandlers {
  runDeterministic: (stepId: string, input: Record<string, unknown>, context: ContextEntry[]) => Promise<Record<string, unknown>>;
  runModelTool: (stepId: string, input: Record<string, unknown>, context: ContextEntry[]) => Promise<string>;
}
export interface WorkflowRunOptions { minConfidence?: number; maxContextChars?: number; maxAttempts?: number; retryDelayMs?: number; }
export interface AgentWorkflowEvalCase {
  caseId: string;
  kind: 'deterministic' | 'model';
  highImpact: boolean;
  rawOutput: string;
  confidence: number;
  humanApproved: boolean;
  simulateFailure?: boolean;
  expectedState: WorkflowState;
}
export interface WorkflowEvalSummary { totalCases: number; baselinePassed: number; gatedPassed: number; gatedAccuracy: number; }

export function compactContextWindow(entries: ContextEntry[], maxChars: number): CompactedContext {
  if (maxChars <= 0) return { entries: [], totalChars: 0, droppedCount: entries.length };
  const pinned = entries.filter((e) => e.pinned);
  const rest = entries.filter((e) => !e.pinned);
  const kept: ContextEntry[] = [];
  let used = 0;

  for (const e of pinned) {
    if (used + e.text.length <= maxChars) { kept.push(e); used += e.text.length; }
  }
  const tailKept: ContextEntry[] = [];
  for (let i = rest.length - 1; i >= 0; i -= 1) {
    if (used + rest[i].text.length <= maxChars) {
      tailKept.unshift(rest[i]);
      used += rest[i].text.length;
    }
  }
  const merged = [...kept, ...tailKept];
  return { entries: merged, totalChars: used, droppedCount: entries.length - merged.length };
}

export function parseStructuredAgentOutput(raw: string): StructuredAgentOutput {
  if (!raw || !raw.trim()) throw new AgentWorkflowError('MALFORMED_OUTPUT', 'Empty model output.');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new AgentWorkflowError('MALFORMED_OUTPUT', 'Model output is not valid JSON.'); }
  const obj = parsed as Record<string, unknown>;
  if (
    !obj || typeof obj !== 'object' ||
    typeof obj.action !== 'string' || !obj.action.trim() ||
    typeof obj.confidence !== 'number' || Number.isNaN(obj.confidence) || obj.confidence < 0 || obj.confidence > 1 ||
    !obj.payload || typeof obj.payload !== 'object' || Array.isArray(obj.payload)
  ) {
    throw new AgentWorkflowError('MALFORMED_OUTPUT', 'Structured output missing valid action, confidence [0..1], or payload object.');
  }
  return { action: obj.action.trim(), confidence: obj.confidence, payload: obj.payload as Record<string, unknown> };
}

export async function executeAgentWorkflow(
  spec: AgentWorkflowSpec,
  handlers: WorkflowHandlers,
  options: WorkflowRunOptions = {}
): Promise<AgentWorkflowResult> {
  if (!spec?.workflowId?.trim() || !Array.isArray(spec.steps) || spec.steps.length === 0) {
    throw new AgentWorkflowError('INVALID_INPUT', 'workflowId and non-empty steps are required.');
  }
  const minConfidence = options.minConfidence ?? 0.75;
  const compactedContext = compactContextWindow(spec.contextEntries, options.maxContextChars ?? 4000);
  const outcomes: WorkflowStepOutcome[] = [];

  for (const step of spec.steps) {
    try {
      let structuredOutput: StructuredAgentOutput | undefined;
      if (step.kind === 'deterministic') {
        await withRetry(() => handlers.runDeterministic(step.stepId, step.input, compactedContext.entries), {
          maxAttempts: options.maxAttempts ?? 2,
          baseDelayMs: options.retryDelayMs ?? 10,
        });
      } else {
        const raw = await withRetry(() => handlers.runModelTool(step.stepId, step.input, compactedContext.entries), {
          maxAttempts: options.maxAttempts ?? 2,
          baseDelayMs: options.retryDelayMs ?? 10,
        });
        structuredOutput = parseStructuredAgentOutput(raw);
        if (structuredOutput.confidence < minConfidence) {
          outcomes.push({ stepId: step.stepId, state: 'ESCALATED_HUMAN_REVIEW', errorCode: 'LOW_CONFIDENCE', structuredOutput });
          continue;
        }
      }
      if (step.highImpact && !step.humanApproved) {
        outcomes.push({ stepId: step.stepId, state: 'ESCALATED_HUMAN_REVIEW', errorCode: 'HUMAN_APPROVAL_REQUIRED', structuredOutput });
        continue;
      }
      outcomes.push({ stepId: step.stepId, state: 'COMPLETED', structuredOutput });
    } catch (err) {
      const code = err instanceof AgentWorkflowError ? err.code : 'DOWNSTREAM_TIMEOUT';
      outcomes.push({ stepId: step.stepId, state: 'ESCALATED_HUMAN_REVIEW', errorCode: code });
    }
  }

  const completedSteps = outcomes.filter((s) => s.state === 'COMPLETED').length;
  const escalatedSteps = outcomes.filter((s) => s.state === 'ESCALATED_HUMAN_REVIEW').length;
  const failedSteps = outcomes.filter((s) => s.state === 'FAILED').length;
  const state: WorkflowState = failedSteps > 0 ? 'FAILED' : escalatedSteps > 0 ? 'ESCALATED_HUMAN_REVIEW' : 'COMPLETED';
  return { workflowId: spec.workflowId.trim(), state, compactedContext, completedSteps, escalatedSteps, failedSteps, steps: outcomes };
}

export async function evaluateAgentWorkflowSuite(cases: AgentWorkflowEvalCase[]): Promise<WorkflowEvalSummary> {
  let baselinePassed = 0;
  let gatedPassed = 0;
  for (const c of cases) {
    if ('COMPLETED' === c.expectedState) baselinePassed += 1;
    const res = await executeAgentWorkflow(
      { workflowId: c.caseId, contextEntries: [{ role: 'user', text: c.caseId }], steps: [{ stepId: c.caseId, kind: c.kind, highImpact: c.highImpact, humanApproved: c.humanApproved, input: {} }] },
      {
        runDeterministic: async () => { if (c.simulateFailure) throw new Error('503'); return { ok: true }; },
        runModelTool: async () => { if (c.simulateFailure) throw new Error('503'); return c.rawOutput; },
      },
      { maxAttempts: 1, retryDelayMs: 1 }
    );
    if (res.state === c.expectedState) gatedPassed += 1;
  }
  const totalCases = cases.length;
  return { totalCases, baselinePassed, gatedPassed, gatedAccuracy: totalCases === 0 ? 0 : Number((gatedPassed / totalCases).toFixed(4)) };
}
