/**
 * React target: renders a CountryComplianceReport to a JSX string snippet
 * the app can drop into a page. Static text only - no interactive charts.
 */
import {
  countFindings,
  validateComplianceReport,
  type ComplianceReportRenderer,
} from './compliance-report-renderer';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const reactReportRenderer: ComplianceReportRenderer = {
  id: 'react',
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
          ? ` <a href="${escapeHtml(finding.sourceUrl)}">${escapeHtml(finding.sourceUrl)}</a>`
          : '';
        return `        <li><strong>${finding.passed ? 'PASS' : 'FAIL'}</strong> ${escapeHtml(finding.ruleId)}: ${escapeHtml(finding.summary)}${source}</li>`;
      })
      .join('\n');
    return [
      '<section className="compliance-report">',
      `  <h2>${escapeHtml(valid.countryName ?? valid.country)} compliance report for ${escapeHtml(valid.domain)}</h2>`,
      `  <p>${passed} passed, ${failed} failed</p>`,
      '  <ul>',
      items,
      '  </ul>',
      '</section>',
    ].join('\n');
  },
};
