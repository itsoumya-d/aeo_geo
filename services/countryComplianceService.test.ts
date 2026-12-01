import { describe, expect, it } from 'vitest';
import {
  evaluateCountryCompliance,
  InvalidComplianceInputError,
  loadCountryPack,
  UnsupportedCountryError,
} from './countryComplianceService';

describe('Country Compliance Pack Engine (US baseline + DE Germany)', () => {
  it('loads default US country pack when no country is supplied (https://oag.ca.gov/privacy/ccpa)', () => {
    const pack = loadCountryPack();
    expect(pack.country).toBe('us');
    expect(pack.name).toBe('United States');
    expect(pack.rules.some((rule) => rule.id === 'US-CCPA-NOTICE-COLLECTION')).toBe(true);

    const report = evaluateCountryCompliance({
      domain: 'example.com',
      hasPrivacyPolicyLink: true,
      hasNoticeAtCollection: true,
      sellsOrSharesPersonalInfo: true,
      hasDoNotSellOrShareLink: true,
      supportsAnnualDisclosureRequests: 2,
    });
    expect(report.country).toBe('us');
    expect(report.compliant).toBe(true);
    expect(report.passedCount).toBe(2);
  });

  it('throws UnsupportedCountryError on unknown country instead of falling back silently', () => {
    expect(() => loadCountryPack('zz')).toThrowError(UnsupportedCountryError);
    expect(() => loadCountryPack('')).toThrowError(UnsupportedCountryError);
    expect(() => evaluateCountryCompliance({ domain: 'example.de' }, 'xx')).toThrowError(UnsupportedCountryError);
  });

  it('DE-DDG-5-IMPRESSUM: validates mandatory commercial Impressum disclosures (https://www.gesetze-im-internet.de/ddg/__5.html)', () => {
    const missing = evaluateCountryCompliance(
      {
        domain: 'shop.example.de',
        isCommercialDigitalService: true,
        isLegalEntity: true,
        impressum: { legalName: 'Beispiel GmbH' },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: { automatedProcessingStaffCount: 5 },
      },
      'de',
    );
    expect(missing.compliant).toBe(false);
    const ddgFinding = missing.findings.find((f) => f.ruleId === 'DE-DDG-5-IMPRESSUM');
    expect(ddgFinding?.passed).toBe(false);
    expect(ddgFinding?.sourceUrl).toBe('https://www.gesetze-im-internet.de/ddg/__5.html');

    const complete = evaluateCountryCompliance(
      {
        domain: 'shop.example.de',
        isCommercialDigitalService: true,
        isLegalEntity: true,
        impressum: {
          legalName: 'Beispiel GmbH',
          streetAddress: 'Friedrichstrasse 10, 10117 Berlin',
          email: 'kontakt@example.de',
          legalForm: 'GmbH',
          authorizedRepresentative: 'Max Mustermann',
        },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: { automatedProcessingStaffCount: 5 },
      },
      'de',
    );
    expect(complete.compliant).toBe(true);
    expect(complete.findings.find((f) => f.ruleId === 'DE-DDG-5-IMPRESSUM')?.passed).toBe(true);
  });

  it('DE-TDDDG-25-CONSENT: gates non-essential tracking on prior GDPR consent (https://www.gesetze-im-internet.de/ttdsg/__25.html)', () => {
    const blocked = evaluateCountryCompliance(
      {
        domain: 'analytics.example.de',
        impressum: {
          legalName: 'Muster AG',
          streetAddress: 'Leopoldstrasse 50, 80802 Muenchen',
          email: 'info@example.de',
        },
        cookies: {
          usesNonEssentialTracking: true,
          hasPriorGdprConsent: false,
        },
        dataProtection: { automatedProcessingStaffCount: 10 },
      },
      'de',
    );
    expect(blocked.compliant).toBe(false);
    const consentFinding = blocked.findings.find((f) => f.ruleId === 'DE-TDDDG-25-CONSENT');
    expect(consentFinding?.passed).toBe(false);
    expect(consentFinding?.sourceUrl).toBe('https://www.gesetze-im-internet.de/ttdsg/__25.html');

    const consented = evaluateCountryCompliance(
      {
        domain: 'analytics.example.de',
        impressum: {
          legalName: 'Muster AG',
          streetAddress: 'Leopoldstrasse 50, 80802 Muenchen',
          email: 'info@example.de',
        },
        cookies: {
          usesNonEssentialTracking: true,
          hasPriorGdprConsent: true,
        },
        dataProtection: { automatedProcessingStaffCount: 10 },
      },
      'de',
    );
    expect(consented.compliant).toBe(true);
  });

  it('DE-BDSG-38-DPO: enforces 20-person automated processing DPO threshold (https://www.gesetze-im-internet.de/bdsg_2018/__38.html)', () => {
    const belowThreshold = evaluateCountryCompliance(
      {
        domain: 'team.example.de',
        impressum: {
          legalName: 'Team GbR',
          streetAddress: 'Hauptstrasse 1, 50667 Koeln',
          email: 'datenschutz@example.de',
        },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: {
          automatedProcessingStaffCount: 19,
          hasDesignatedDpo: false,
        },
      },
      'de',
    );
    expect(belowThreshold.compliant).toBe(true);
    expect(belowThreshold.findings.find((f) => f.ruleId === 'DE-BDSG-38-DPO')?.passed).toBe(true);

    const atThresholdMissingDpo = evaluateCountryCompliance(
      {
        domain: 'team.example.de',
        impressum: {
          legalName: 'Team GbR',
          streetAddress: 'Hauptstrasse 1, 50667 Koeln',
          email: 'datenschutz@example.de',
        },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: {
          automatedProcessingStaffCount: 20,
          hasDesignatedDpo: false,
        },
      },
      'de',
    );
    expect(atThresholdMissingDpo.compliant).toBe(false);
    const dpoFinding = atThresholdMissingDpo.findings.find((f) => f.ruleId === 'DE-BDSG-38-DPO');
    expect(dpoFinding?.passed).toBe(false);
    expect(dpoFinding?.sourceUrl).toBe('https://www.gesetze-im-internet.de/bdsg_2018/__38.html');
  });

  it('rejects empty domain or negative staff counts with InvalidComplianceInputError', () => {
    expect(() => evaluateCountryCompliance({ domain: '   ' }, 'de')).toThrowError(InvalidComplianceInputError);
    expect(() =>
      evaluateCountryCompliance(
        {
          domain: 'valid.example.de',
          dataProtection: { automatedProcessingStaffCount: -1 },
        },
        'de',
      ),
    ).toThrowError(InvalidComplianceInputError);
  });
});
