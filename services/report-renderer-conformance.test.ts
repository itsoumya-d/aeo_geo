import { describe, expect, it } from 'vitest';
import type { CountryComplianceReport } from './countryComplianceService';
import {
  angularReportRenderer,
  flutterReportRenderer,
  getReportRenderer,
  InvalidReportError,
  reactReportRenderer,
} from '../targets/index';

const FIXTURE: CountryComplianceReport = {
  country: 'sg',
  countryName: 'Singapore',
  rulesAsOf: '2026-12-06',
  domain: 'example.sg',
  compliant: false,
  findings: [
    {
      ruleId: 'SG-PRIVACY-001',
      passed: true,
      summary: 'Privacy policy link present',
      sourceUrl: 'https://www.pdpc.gov.sg/overview',
    },
    {
      ruleId: 'SG-CONSENT-002',
      passed: false,
      summary: 'Fee $5 <b>not</b> disclosed & recorded',
      sourceUrl: 'https://www.pdpc.gov.sg/consent',
    },
  ],
  passedCount: 1,
  failedCount: 1,
  timeZone: 'Asia/Singapore',
  staleSourceWarnings: [],
};

const TARGETS = [reactReportRenderer, flutterReportRenderer, angularReportRenderer];

describe('compliance report renderer conformance', () => {
  it('conformance_normal_case_both_targets_render_fixture', () => {
    for (const renderer of TARGETS) {
      const output = renderer.render(FIXTURE);
      expect(output).toContain('example.sg');
      expect(output).toContain('Singapore');
      expect(output).toContain('1 passed, 1 failed');
      expect(output).toContain('SG-PRIVACY-001');
      expect(output).toContain('SG-CONSENT-002');
    }
    expect(reactReportRenderer.render(FIXTURE)).toContain('&lt;b&gt;');
    expect(reactReportRenderer.render(FIXTURE)).toContain('$5');
    expect(flutterReportRenderer.render(FIXTURE)).toContain('\\$5');
    expect(flutterReportRenderer.render(FIXTURE)).toContain('<b>not</b>');
    const ng = angularReportRenderer.render(FIXTURE);
    expect(ng).toContain('@Component(');
    expect(ng).toContain('ComplianceReportComponent');
    expect(ng).toContain('&lt;b&gt;');
  });

  it('conformance_capabilities_match_actual_output', () => {
    expect(reactReportRenderer.capabilities.externalLinks).toBe(true);
    expect(reactReportRenderer.render(FIXTURE)).toContain('href="https://www.pdpc.gov.sg/overview"');
    expect(angularReportRenderer.capabilities.externalLinks).toBe(true);
    expect(angularReportRenderer.render(FIXTURE)).toContain('href="https://www.pdpc.gov.sg/overview"');
    expect(flutterReportRenderer.capabilities.externalLinks).toBe(false);
    expect(flutterReportRenderer.render(FIXTURE)).not.toContain('href=');
    for (const renderer of TARGETS) {
      expect(renderer.capabilities).toMatchObject({
        title: true,
        findings: true,
        scoreSummary: true,
        interactiveCharts: false,
      });
    }
  });

  it('conformance_malformed_input_rejected_identically', () => {
    const badDomain = { ...FIXTURE, domain: '' };
    for (const renderer of TARGETS) {
      expect(() => renderer.render(badDomain)).toThrowError(InvalidReportError);
      expect(() => renderer.render(badDomain)).toThrowError(/domain/);
    }
    const badFindings = { ...FIXTURE, findings: 'nope' };
    for (const renderer of TARGETS) {
      expect(() => renderer.render(badFindings as unknown as CountryComplianceReport)).toThrowError(/findings/);
    }
  });

  it('conformance_unknown_renderer_lists_available', () => {
    expect(() => getReportRenderer('vue')).toThrowError(/react/);
    expect(() => getReportRenderer('vue')).toThrowError(/flutter/);
    expect(() => getReportRenderer('vue')).toThrowError(/angular/);
    expect(getReportRenderer(' React ').id).toBe('react');
    expect(getReportRenderer('FLUTTER').id).toBe('flutter');
    expect(getReportRenderer(' Angular ').id).toBe('angular');
  });

  it('conformance_empty_findings_render_zero_counts', () => {
    const empty: CountryComplianceReport = {
      ...FIXTURE,
      findings: [],
      passedCount: 0,
      failedCount: 0,
      compliant: true,
    };
    for (const renderer of TARGETS) {
      const output = renderer.render(empty);
      expect(output).toContain('0 passed, 0 failed');
      expect(output).toContain('example.sg');
    }
  });

  it('conformance_angular_escapes_template_interpolation', () => {
    const injected: CountryComplianceReport = {
      ...FIXTURE,
      findings: [
        {
          ruleId: 'SG-XSS-003',
          passed: false,
          summary: 'Payload {{7*7}} `alert(1)`',
          sourceUrl: 'https://www.pdpc.gov.sg/security',
        },
      ],
    };
    const out = angularReportRenderer.render(injected);
    expect(out).not.toContain('{{7*7}}');
    expect(out).toContain('&#123;&#123;7*7&#125;&#125;');
    expect(out).toContain('&#96;alert(1)&#96;');
  });
});
