/**
 * Workflow Scheme Migration & Issue Hierarchy Engine
 * Validates and analyzes Jira Data Center to Cloud workflow configurations,
 * issue type hierarchies, permission schemes, and cutover readiness.
 */

export interface IssueTypeHierarchyNode {
  id: string;
  name: string;
  level: number;
  subTypeIds?: string[];
}

export interface WorkflowTransition {
  id: string;
  name: string;
  fromStatus: string;
  toStatus: string;
  screenId?: string;
  validators?: string[];
  postFunctions?: string[];
}

export interface PermissionGrant {
  permission: string;
  grantedTo: string;
}

export interface WorkflowSchemeConfig {
  schemeId: string;
  name: string;
  description?: string;
  initialStatus: string;
  issueTypeHierarchy: IssueTypeHierarchyNode[];
  statuses: string[];
  transitions: WorkflowTransition[];
  permissionScheme: { schemeId: string; grants: PermissionGrant[] };
  automationRules?: Array<{ ruleId: string; trigger: string; action: string }>;
}

export interface MigrationIssue {
  code: string;
  severity: "error" | "warning" | "info";
  domain: "hierarchy" | "workflow" | "permission" | "automation";
  message: string;
  remediation?: string;
}

export interface MigrationCutoverReport {
  schemeId: string;
  readinessScore: number;
  status: "ready" | "needs_remediation" | "blocked";
  issues: MigrationIssue[];
  cloudCompatibleTransitions: number;
  hierarchyLevels: number;
  unreachableStatuses: string[];
  remediationSteps: string[];
}

export class WorkflowMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowMigrationError";
  }
}

export function validateWorkflowScheme(config: WorkflowSchemeConfig): MigrationCutoverReport {
  if (!config || typeof config !== "object") throw new WorkflowMigrationError("invalid configuration: config object is required");
  if (!config.schemeId || !config.schemeId.trim()) throw new WorkflowMigrationError("schemeId is required");
  if (!Array.isArray(config.statuses) || config.statuses.length === 0) throw new WorkflowMigrationError("statuses array must contain at least one status");
  if (!config.initialStatus || !config.statuses.includes(config.initialStatus)) throw new WorkflowMigrationError(`initialStatus "${config.initialStatus}" must be defined in statuses`);
  if (!Array.isArray(config.issueTypeHierarchy) || config.issueTypeHierarchy.length === 0) throw new WorkflowMigrationError("issueTypeHierarchy must contain at least one issue type");

  const issues: MigrationIssue[] = [];
  const remediationSteps: string[] = [];
  const statusSet = new Set(config.statuses);

  // Hierarchy
  const levels = new Set<number>();
  for (const node of config.issueTypeHierarchy) {
    if (typeof node.level !== "number" || node.level < 0) {
      throw new WorkflowMigrationError(`invalid hierarchy level for node ${node.id}: level must be non-negative integer`);
    }
    levels.add(node.level);
  }
  if (!levels.has(1)) {
    issues.push({ code: "HIERARCHY_MISSING_STANDARD_LEVEL", severity: "error", domain: "hierarchy", message: "Issue hierarchy must include standard level 1 (e.g. Task/Story/Bug)", remediation: "Add standard level 1 issue types to hierarchy mapping" });
    remediationSteps.push("Define level 1 standard issue types");
  }

  // Transitions & reachability
  let compatibleTransitions = 0;
  const reachableStatuses = new Set<string>([config.initialStatus]);
  for (const t of config.transitions || []) {
    if (t.fromStatus !== "*" && !statusSet.has(t.fromStatus)) throw new WorkflowMigrationError(`transition ${t.id} references non-existent fromStatus: ${t.fromStatus}`);
    if (!statusSet.has(t.toStatus)) throw new WorkflowMigrationError(`transition ${t.id} references non-existent toStatus: ${t.toStatus}`);

    if (t.fromStatus === "*") {
      for (const s of config.statuses) reachableStatuses.add(s);
    } else if (reachableStatuses.has(t.fromStatus)) {
      reachableStatuses.add(t.toStatus);
    }

    const hasDeprecatedScript = (t.validators || []).some(v => v.includes("scriptrunner") || v.includes("groovy"));
    if (hasDeprecatedScript) {
      issues.push({ code: "DEPRECATED_SERVER_SCRIPT_VALIDATOR", severity: "warning", domain: "workflow", message: `Transition ${t.name} (${t.id}) uses server script validator not natively supported on Cloud`, remediation: "Migrate custom server script validators to Jira Cloud Automation expressions" });
      remediationSteps.push(`Convert script validator on ${t.name} to Cloud Automation rule`);
    } else {
      compatibleTransitions++;
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const t of config.transitions || []) {
      if (t.fromStatus !== "*" && reachableStatuses.has(t.fromStatus) && !reachableStatuses.has(t.toStatus)) {
        reachableStatuses.add(t.toStatus);
        changed = true;
      }
    }
  }

  const unreachableStatuses = config.statuses.filter(s => !reachableStatuses.has(s));
  if (unreachableStatuses.length > 0) {
    issues.push({ code: "WORKFLOW_UNREACHABLE_STATUS", severity: "error", domain: "workflow", message: `Unreachable status(es) detected: ${unreachableStatuses.join(", ")}`, remediation: "Add incoming transition or wildcard transition to make statuses reachable" });
    remediationSteps.push(`Add incoming transition paths for ${unreachableStatuses.join(", ")}`);
  }

  // Permissions
  for (const g of config.permissionScheme?.grants || []) {
    if (["ADMINISTER_PROJECTS", "DELETE_ISSUES", "CLOSE_ISSUES"].includes(g.permission) && ["Anyone", "Public", "jira-users"].includes(g.grantedTo)) {
      issues.push({ code: "PERM_INSECURE_GRANT", severity: "warning", domain: "permission", message: `Insecure permission grant: ${g.permission} granted to ${g.grantedTo}`, remediation: "Restrict sensitive project administration permissions to explicit administrator roles" });
      remediationSteps.push(`Restrict ${g.permission} to project-admins`);
    }
  }

  let penalty = 0;
  for (const issue of issues) penalty += issue.severity === "error" ? 30 : 10;
  const readinessScore = Math.max(0, Math.min(100, 100 - penalty));

  let status: MigrationCutoverReport["status"] = "ready";
  if (issues.some(i => i.severity === "error") || readinessScore < 50) status = "blocked";
  else if (issues.length > 0 || readinessScore < 80) status = "needs_remediation";

  return { schemeId: config.schemeId, readinessScore, status, issues, cloudCompatibleTransitions: compatibleTransitions, hierarchyLevels: levels.size, unreachableStatuses, remediationSteps };
}
