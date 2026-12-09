/**
 * Report rendering targets: one core report model, one renderer per UI
 * framework. Add a framework by adding a renderer beside these and
 * registering it here - callers select by id, never by framework type.
 */
import {
  InvalidReportError,
  type ComplianceReportRenderer,
} from './compliance-report-renderer';
import { angularReportRenderer } from './angular-report-renderer';
import { flutterReportRenderer } from './flutter-report-renderer';
import { reactReportRenderer } from './react-report-renderer';

export {
  InvalidReportError,
  validateComplianceReport,
  countFindings,
  type ComplianceReportRenderer,
  type RendererCapabilities,
} from './compliance-report-renderer';
export { angularReportRenderer } from './angular-report-renderer';
export { reactReportRenderer } from './react-report-renderer';
export { flutterReportRenderer } from './flutter-report-renderer';

export const reportRenderers: Readonly<Record<string, ComplianceReportRenderer>> = {
  react: reactReportRenderer,
  flutter: flutterReportRenderer,
  angular: angularReportRenderer,
};

export function getReportRenderer(id: string): ComplianceReportRenderer {
  const key = typeof id === 'string' ? id.trim().toLowerCase() : '';
  const renderer = reportRenderers[key];
  if (!renderer) {
    throw new InvalidReportError(
      `Unknown report renderer '${id}'. Next: use one of: ${Object.keys(reportRenderers).join(', ')}.`,
    );
  }
  return renderer;
}
