import { describe, it, expect } from "vitest";
import { validateWorkflowScheme, WorkflowMigrationError, WorkflowSchemeConfig } from "./workflowMigrationService";

describe("Workflow Scheme Migration & Issue Hierarchy Engine", () => {
  it("normal case: validates well-structured Cloud-ready workflow scheme with high readiness", () => {
    const validConfig: WorkflowSchemeConfig = {
      schemeId: "WF-CLOUD-01",
      name: "Engineering Standard Workflow",
      initialStatus: "OPEN",
      statuses: ["OPEN", "IN_PROGRESS", "REVIEW", "DONE"],
      issueTypeHierarchy: [
        { id: "subtask", name: "Sub-task", level: 0 },
        { id: "story", name: "Story", level: 1 },
        { id: "epic", name: "Epic", level: 2 },
      ],
      transitions: [
        { id: "t1", name: "Start Work", fromStatus: "OPEN", toStatus: "IN_PROGRESS" },
        { id: "t2", name: "Submit Review", fromStatus: "IN_PROGRESS", toStatus: "REVIEW" },
        { id: "t3", name: "Complete", fromStatus: "REVIEW", toStatus: "DONE" },
      ],
      permissionScheme: {
        schemeId: "PERM-01",
        grants: [{ permission: "ADMINISTER_PROJECTS", grantedTo: "project-admins" }],
      },
    };

    const report = validateWorkflowScheme(validConfig);
    expect(report.schemeId).toBe("WF-CLOUD-01");
    expect(report.readinessScore).toBe(100);
    expect(report.status).toBe("ready");
    expect(report.unreachableStatuses).toHaveLength(0);
    expect(report.hierarchyLevels).toBe(3);
    expect(report.cloudCompatibleTransitions).toBe(3);
  });

  it("empty input: rejects missing configuration or empty status array with explicit error", () => {
    expect(() => validateWorkflowScheme(null as any)).toThrowError(WorkflowMigrationError);
    expect(() => validateWorkflowScheme({} as any)).toThrowError("schemeId is required");
    expect(() =>
      validateWorkflowScheme({
        schemeId: "EMPTY-01", name: "Empty", initialStatus: "OPEN", statuses: [],
        issueTypeHierarchy: [], transitions: [], permissionScheme: { schemeId: "P1", grants: [] },
      })
    ).toThrowError("statuses array must contain at least one status");
  });

  it("malformed input: rejects invalid hierarchy levels or transitions referencing missing statuses", () => {
    expect(() =>
      validateWorkflowScheme({
        schemeId: "ERR-01", name: "Bad Hierarchy", initialStatus: "OPEN", statuses: ["OPEN"],
        issueTypeHierarchy: [{ id: "bad", name: "Bad", level: -1 }], transitions: [],
        permissionScheme: { schemeId: "P1", grants: [] },
      })
    ).toThrowError("level must be non-negative integer");

    expect(() =>
      validateWorkflowScheme({
        schemeId: "ERR-02", name: "Bad Transition", initialStatus: "OPEN", statuses: ["OPEN", "DONE"],
        issueTypeHierarchy: [{ id: "task", name: "Task", level: 1 }],
        transitions: [{ id: "t1", name: "Unknown Dest", fromStatus: "OPEN", toStatus: "NON_EXISTENT" }],
        permissionScheme: { schemeId: "P1", grants: [] },
      })
    ).toThrowError("transition t1 references non-existent toStatus: NON_EXISTENT");
  });

  it("boundary value: evaluates exact readiness thresholds and single-status minimal workflows", () => {
    const minimal: WorkflowSchemeConfig = {
      schemeId: "WF-MIN-01", name: "Minimal Workflow", initialStatus: "ACTIVE", statuses: ["ACTIVE"],
      issueTypeHierarchy: [{ id: "task", name: "Task", level: 1 }], transitions: [],
      permissionScheme: { schemeId: "P1", grants: [] },
    };
    expect(validateWorkflowScheme(minimal).readinessScore).toBe(100);

    const withWarning: WorkflowSchemeConfig = {
      ...minimal,
      transitions: [{ id: "t1", name: "Custom Script Step", fromStatus: "ACTIVE", toStatus: "ACTIVE", validators: ["custom.groovy.scriptrunner.check()"] }],
    };
    const reportWarn = validateWorkflowScheme(withWarning);
    expect(reportWarn.readinessScore).toBe(90);
    expect(reportWarn.status).toBe("needs_remediation");
  });

  it("dependency failure: detects orphaned unreachable statuses in the state machine graph", () => {
    const brokenStateMachine: WorkflowSchemeConfig = {
      schemeId: "WF-BROKEN-01", name: "Broken Graph", initialStatus: "OPEN", statuses: ["OPEN", "IN_PROGRESS", "ORPHANED_STATUS"],
      issueTypeHierarchy: [{ id: "task", name: "Task", level: 1 }],
      transitions: [{ id: "t1", name: "Start", fromStatus: "OPEN", toStatus: "IN_PROGRESS" }],
      permissionScheme: { schemeId: "P1", grants: [] },
    };
    const report = validateWorkflowScheme(brokenStateMachine);
    expect(report.unreachableStatuses).toContain("ORPHANED_STATUS");
    expect(report.status).toBe("blocked");
  });

  it("invariant property: cutover readiness score is strictly bounded between 0 and 100", () => {
    const severelyDegraded: WorkflowSchemeConfig = {
      schemeId: "WF-SEV-01", name: "Massive Incompatibilities", initialStatus: "OPEN",
      statuses: ["OPEN", "ORPHAN1", "ORPHAN2", "ORPHAN3", "ORPHAN4"],
      issueTypeHierarchy: [{ id: "custom", name: "Custom Level 5", level: 5 }],
      transitions: [
        { id: "t1", name: "S1", fromStatus: "OPEN", toStatus: "OPEN", validators: ["groovy"] },
        { id: "t2", name: "S2", fromStatus: "OPEN", toStatus: "OPEN", validators: ["scriptrunner"] },
      ],
      permissionScheme: {
        schemeId: "P1",
        grants: [
          { permission: "ADMINISTER_PROJECTS", grantedTo: "Anyone" },
          { permission: "DELETE_ISSUES", grantedTo: "Public" },
        ],
      },
    };
    const report = validateWorkflowScheme(severelyDegraded);
    expect(report.readinessScore).toBe(0);
    expect(report.status).toBe("blocked");
  });
});
