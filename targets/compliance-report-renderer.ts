/**
 * Shared interface every compliance-report UI target must satisfy.
 *
 * One core report model (CountryComplianceReport from
 * services/countryComplianceService.ts), one renderer contract per UI
 * framework. Targets declare their capabilities honestly; anything a
 * target cannot do is declared false, never hidden.
 */
import type { CountryComplianceReport } from '../services/countryComplianceService';

export interface RendererCapabilities {
  title: boolean;
  findings: boolean;
  scoreSummary: boolean;
  externalLinks: boolean;
  interactiveCharts: boolean;
}

export interface ComplianceReportRenderer {
  readonly id: string;
  readonly capabilities: Readonly<RendererCapabilities>;
  render(report: CountryComplianceReport): string;
}

export class InvalidReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidReportError';
  }
}

export function validateComplianceReport(report: CountryComplianceReport): CountryComplianceReport {
  if (!report || typeof report !== 'object') {
    throw new InvalidReportError(
      'report must be a CountryComplianceReport object. Next: pass the result of evaluateCountryCompliance().',
    );
  }
  if (typeof report.domain !== 'string' || !report.domain.trim()) {
    throw new InvalidReportError(
      'report.domain must be a non-empty string. Next: pass the audited domain, for example "example.sg".',
    );
  }
  if (!Array.isArray(report.findings)) {
    throw new InvalidReportError(
      'report.findings must be an array. Next: pass findings from evaluateCountryCompliance() (an empty array is valid).',
    );
  }
  report.findings.forEach((finding, index) => {
    if (!finding || typeof finding !== 'object') {
      throw new InvalidReportError(`report.findings[${index}] must be an object with ruleId, passed and summary.`);
    }
    if (typeof finding.ruleId !== 'string' || !finding.ruleId.trim()) {
      throw new InvalidReportError(`report.findings[${index}].ruleId must be a non-empty string.`);
    }
    if (typeof finding.summary !== 'string') {
      throw new InvalidReportError(`report.findings[${index}].summary must be a string.`);
    }
    if (typeof finding.passed !== 'boolean') {
      throw new InvalidReportError(`report.findings[${index}].passed must be a boolean.`);
    }
    if (finding.sourceUrl !== undefined && typeof finding.sourceUrl !== 'string') {
      throw new InvalidReportError(`report.findings[${index}].sourceUrl must be a string when present.`);
    }
  });
  return report;
}

export function countFindings(report: CountryComplianceReport): { passed: number; failed: number } {
  const passed = report.findings.filter((finding) => finding.passed).length;
  return { passed, failed: report.findings.length - passed };
}
