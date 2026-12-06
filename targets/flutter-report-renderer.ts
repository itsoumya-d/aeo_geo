/**
 * Flutter target: renders a CountryComplianceReport to Dart widget source.
 * Stateless, static text only - source URLs are plain text because this
 * target declares externalLinks: false (no url_launcher dependency).
 */
import {
  countFindings,
  validateComplianceReport,
  type ComplianceReportRenderer,
} from './compliance-report-renderer';

function escapeDartString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\$/g, '\\$')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

export const flutterReportRenderer: ComplianceReportRenderer = {
  id: 'flutter',
  capabilities: {
    title: true,
    findings: true,
    scoreSummary: true,
    externalLinks: false,
    interactiveCharts: false,
  },
  render(report) {
    const valid = validateComplianceReport(report);
    const { passed, failed } = countFindings(valid);
    const title = `${valid.countryName ?? valid.country} compliance report for ${valid.domain}`;
    const findingLines = valid.findings.map((finding) => {
      const source = finding.sourceUrl ? ` (${finding.sourceUrl})` : '';
      const text = `${finding.passed ? 'PASS' : 'FAIL'} ${finding.ruleId}: ${finding.summary}${source}`;
      return `        Text('${escapeDartString(text)}'),`;
    });
    return [
      "import 'package:flutter/material.dart';",
      '',
      'class ComplianceReportView extends StatelessWidget {',
      '  const ComplianceReportView({super.key});',
      '',
      '  @override',
      '  Widget build(BuildContext context) {',
      '    return Column(',
      '      crossAxisAlignment: CrossAxisAlignment.start,',
      '      children: [',
      `        Text('${escapeDartString(title)}'),`,
      `        Text('${passed} passed, ${failed} failed'),`,
      ...findingLines,
      '      ],',
      '    );',
      '  }',
      '}',
      '',
    ].join('\n');
  },
};
