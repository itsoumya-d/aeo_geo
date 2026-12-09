/**
 * Angular target: renders a CountryComplianceReport to a standalone Angular
 * component snippet (`@Component`). Escapes HTML entities and Angular template
 * interpolation (`{{`/`}}`) so report text cannot inject bindings.
 */
import {
  countFindings,
  validateComplianceReport,
  type ComplianceReportRenderer,
} from './compliance-report-renderer';

function escapeAngularTemplate(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\{\{/g, '&#123;&#123;')
    .replace(/\}\}/g, '&#125;&#125;')
    .replace(/`/g, '&#96;');
}

export const angularReportRenderer: ComplianceReportRenderer = {
  id: 'angular',
  capabilities: {
    title: true,
    findings: true,
    scoreSummary: true,
    externalLinks: true,
    interactiveCharts: false,
  },
  render(report) {
    const valid = validateComplianceReport(report);
    const { passed, failed } = countFindings(valid);
    const items = valid.findings
      .map((finding) => {
        const source = finding.sourceUrl
          ? ` <a href="${escapeAngularTemplate(finding.sourceUrl)}">${escapeAngularTemplate(finding.sourceUrl)}</a>`
          : '';
        return `        <li><strong>${finding.passed ? 'PASS' : 'FAIL'}</strong> ${escapeAngularTemplate(finding.ruleId)}: ${escapeAngularTemplate(finding.summary)}${source}</li>`;
      })
      .join('\n');
    return [
      "import { Component } from '@angular/core';",
      '',
      '@Component({',
      "  standalone: true,",
      "  selector: 'app-compliance-report',",
      '  template: `',
      '    <section class="compliance-report">',
      `      <h2>${escapeAngularTemplate(valid.countryName ?? valid.country)} compliance report for ${escapeAngularTemplate(valid.domain)}</h2>`,
      `      <p>${passed} passed, ${failed} failed</p>`,
      '      <ul>',
      items,
      '      </ul>',
      '    </section>',
      '  `,',
      '})',
      'export class ComplianceReportComponent {}',
      '',
    ].join('\n');
  },
};
