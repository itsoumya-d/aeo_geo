import { describe, expect, it } from 'vitest';
import sgEvalCases from '../packs/sg/eval_cases.json';
import {
  evaluateCountryCompliance,
  InvalidComplianceInputError,
  loadCountryPack,
  UnsupportedCountryError,
  type WebsiteGovernanceInput,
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

  it('NL-BW-3-15D-DISCLOSURE: validates KvK, phone, address, and btw-id disclosures (https://ondernemersplein.overheid.nl/wetten-en-regels/regels-voor-bedrijfscorrespondentie/)', () => {
    const missing = evaluateCountryCompliance(
      {
        domain: 'shop.example.nl',
        sellsOnlineServices: true,
        impressum: {
          legalName: 'Voorbeeld B.V.',
          streetAddress: 'Herengracht 100, Amsterdam',
          email: 'info@example.nl',
        },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: { dataBreachNotifyHours: 48 },
      },
      'nl',
    );
    expect(missing.compliant).toBe(false);
    const finding = missing.findings.find((f) => f.ruleId === 'NL-BW-3-15D-DISCLOSURE');
    expect(finding?.passed).toBe(false);
    expect(finding?.sourceUrl).toBe(
      'https://ondernemersplein.overheid.nl/wetten-en-regels/regels-voor-bedrijfscorrespondentie/',
    );

    const complete = evaluateCountryCompliance(
      {
        domain: 'shop.example.nl',
        sellsOnlineServices: true,
        impressum: {
          legalName: 'Voorbeeld B.V.',
          streetAddress: 'Herengracht 100, Amsterdam',
          email: 'info@example.nl',
          phone: '+31 20 123 4567',
          registerNumber: '64193632',
          vatId: 'NL123456789B01',
        },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: { dataBreachNotifyHours: 72 },
      },
      'nl',
    );
    expect(complete.country).toBe('nl');
    expect(complete.compliant).toBe(true);
    expect(complete.passedCount).toBe(3);
  });

  it('NL-TW-11-7A-COOKIES: requires prior consent for non-essential tracking cookies (https://www.autoriteitpersoonsgegevens.nl/en/themes/internet-and-smart-devices/cookies)', () => {
    const blocked = evaluateCountryCompliance(
      {
        domain: 'track.example.nl',
        impressum: {
          legalName: 'Data B.V.',
          streetAddress: 'Keizersgracht 50, Amsterdam',
          email: 'privacy@example.nl',
          phone: '+31 20 555 0100',
          registerNumber: '12345678',
        },
        cookies: { usesNonEssentialTracking: true, hasPriorGdprConsent: false },
        dataProtection: { dataBreachNotifyHours: 24 },
      },
      'nl',
    );
    expect(blocked.compliant).toBe(false);
    const cookieFinding = blocked.findings.find((f) => f.ruleId === 'NL-TW-11-7A-COOKIES');
    expect(cookieFinding?.passed).toBe(false);
    expect(cookieFinding?.sourceUrl).toBe(
      'https://www.autoriteitpersoonsgegevens.nl/en/themes/internet-and-smart-devices/cookies',
    );
  });

  it('NL-AVG-33-DATALEK-72H: enforces 72-hour Autoriteit Persoonsgegevens breach SLA and rejects invalid hours (https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken/zo-meldt-u-een-datalek)', () => {
    const late = evaluateCountryCompliance(
      {
        domain: 'cloud.example.nl',
        impressum: {
          legalName: 'Cloud B.V.',
          streetAddress: 'Damrak 1, Amsterdam',
          email: 'sec@example.nl',
          phone: '+31 20 777 8899',
          registerNumber: '87654321',
        },
        cookies: { usesNonEssentialTracking: true, hasPriorGdprConsent: true },
        dataProtection: { dataBreachNotifyHours: 96 },
      },
      'nl',
    );
    expect(late.compliant).toBe(false);
    const slaFinding = late.findings.find((f) => f.ruleId === 'NL-AVG-33-DATALEK-72H');
    expect(slaFinding?.passed).toBe(false);
    expect(slaFinding?.sourceUrl).toBe(
      'https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken/zo-meldt-u-een-datalek',
    );

    expect(() =>
      evaluateCountryCompliance(
        {
          domain: 'cloud.example.nl',
          dataProtection: { dataBreachNotifyHours: 0 },
        },
        'nl',
      ),
    ).toThrowError(InvalidComplianceInputError);
  });

  it('SG-PDPA-ACCOUNTABILITY-DPO: enforces DPO designation, privacy policy link, and notification at collection (https://www.pdpc.gov.sg/data-protection-obligations)', () => {
    const src = 'https://www.pdpc.gov.sg/data-protection-obligations';
    const missing = evaluateCountryCompliance(
      {
        domain: 'app.example.sg',
        hasPrivacyPolicyLink: true,
        hasNoticeAtCollection: false,
        sellsOnlineServices: false,
        dataProtection: { hasDesignatedDpo: false, dataBreachNotifyHours: 48 },
      },
      'sg',
    );
    expect(missing.compliant).toBe(false);
    const finding = missing.findings.find((f) => f.ruleId === 'SG-PDPA-ACCOUNTABILITY-DPO');
    expect(finding?.passed).toBe(false);
    expect(finding?.sourceUrl).toBe(src);
  });

  it('SG-IRAS-GST-PRICE-DISPLAY: rejects GST-exclusive price displays ($100 + 9% GST) and approves GST-inclusive ($109 w/GST) on SG storefronts (https://www.iras.gov.sg/taxes/goods-services-tax-(gst)/basics-of-gst/invoicing-price-display-and-record-keeping/displaying-and-quoting-prices)', () => {
    const src =
      'https://www.iras.gov.sg/taxes/goods-services-tax-(gst)/basics-of-gst/invoicing-price-display-and-record-keeping/displaying-and-quoting-prices';
    const exclusive = evaluateCountryCompliance(
      {
        domain: 'shop.example.sg',
        hasPrivacyPolicyLink: true,
        hasNoticeAtCollection: true,
        sellsOnlineServices: true,
        displaysGstInclusivePrices: false,
        dataProtection: { hasDesignatedDpo: true, dataBreachNotifyHours: 48 },
      },
      'sg',
    );
    expect(exclusive.compliant).toBe(false);
    const gstFail = exclusive.findings.find((f) => f.ruleId === 'SG-IRAS-GST-PRICE-DISPLAY');
    expect(gstFail?.passed).toBe(false);
    expect(gstFail?.sourceUrl).toBe(src);

    const inclusive = evaluateCountryCompliance(
      {
        domain: 'shop.example.sg',
        hasPrivacyPolicyLink: true,
        hasNoticeAtCollection: true,
        sellsOnlineServices: true,
        displaysGstInclusivePrices: true,
        dataProtection: { hasDesignatedDpo: true, dataBreachNotifyHours: 48 },
      },
      'sg',
    );
    expect(inclusive.compliant).toBe(true);
    expect(inclusive.passedCount).toBe(3);
  });

  it('SG-PDPA-26D-BREACH-72H: enforces PDPC 3-calendar-day (72h) notification SLA (https://www.pdpc.gov.sg/organisations/e-services/report-your-organisations-data-breach)', () => {
    const src = 'https://www.pdpc.gov.sg/organisations/e-services/report-your-organisations-data-breach';
    const late = evaluateCountryCompliance(
      {
        domain: 'cloud.example.sg',
        hasPrivacyPolicyLink: true,
        hasNoticeAtCollection: true,
        sellsOnlineServices: false,
        dataProtection: { hasDesignatedDpo: true, dataBreachNotifyHours: 96 },
      },
      'sg',
    );
    expect(late.compliant).toBe(false);
    const slaFinding = late.findings.find((f) => f.ruleId === 'SG-PDPA-26D-BREACH-72H');
    expect(slaFinding?.passed).toBe(false);
    expect(slaFinding?.sourceUrl).toBe(src);
  });

  it('evaluates all 12 judged SG compliance cases in packs/sg/eval_cases.json with 100% expected precision', () => {
    expect(sgEvalCases).toHaveLength(12);
    for (const c of sgEvalCases) {
      const report = evaluateCountryCompliance(c.input as WebsiteGovernanceInput, 'sg');
      expect(report.compliant, c.case_id).toBe(c.expected_compliant);
      const failedIds = report.findings.filter((f) => !f.passed).map((f) => f.ruleId);
      expect(failedIds, c.case_id).toEqual(c.expected_failed_rule_ids);
    }
  });

  it('GB-COMPANIES-DISCLOSURE: validates UK limited company website disclosures (https://www.gov.uk/running-a-limited-company/signs-stationery-and-promotional-material)', () => {
    const src = 'https://www.gov.uk/running-a-limited-company/signs-stationery-and-promotional-material';
    const incomplete = evaluateCountryCompliance(
      {
        domain: 'example.co.uk',
        isCommercialDigitalService: true,
        isLegalEntity: true,
        impressum: { legalName: 'Example Ltd' },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: { dataBreachNotifyHours: 48 },
      },
      'gb',
    );
    expect(incomplete.compliant).toBe(false);
    const failFinding = incomplete.findings.find((f) => f.ruleId === 'GB-COMPANIES-DISCLOSURE');
    expect(failFinding?.passed).toBe(false);
    expect(failFinding?.sourceUrl).toBe(src);

    const complete = evaluateCountryCompliance(
      {
        domain: 'example.co.uk',
        isCommercialDigitalService: true,
        isLegalEntity: true,
        impressum: {
          legalName: 'Example Ltd',
          registerNumber: '12345678',
          streetAddress: '10 Downing Street, London, SW1A 2AA',
          registrationJurisdiction: 'England and Wales',
        },
        cookies: { usesNonEssentialTracking: false },
        dataProtection: { dataBreachNotifyHours: 48 },
      },
      'gb',
    );
    expect(complete.compliant).toBe(true);
    expect(complete.passedCount).toBe(3);
  });

  it('GB-PECR-REG6-COOKIES: enforces PECR prior active consent for non-essential cookies (https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/cookies-and-similar-technologies/)', () => {
    const src =
      'https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/cookies-and-similar-technologies/';
    const unconsented = evaluateCountryCompliance(
      {
        domain: 'shop.co.uk',
        impressum: {
          legalName: 'Shop UK Ltd',
          registerNumber: '87654321',
          streetAddress: '1 Baker Street, London',
          registrationJurisdiction: 'England and Wales',
        },
        cookies: { usesNonEssentialTracking: true, hasPriorGdprConsent: false },
        dataProtection: { dataBreachNotifyHours: 24 },
      },
      'gb',
    );
    expect(unconsented.compliant).toBe(false);
    const cookieFinding = unconsented.findings.find((f) => f.ruleId === 'GB-PECR-REG6-COOKIES');
    expect(cookieFinding?.passed).toBe(false);
    expect(cookieFinding?.sourceUrl).toBe(src);
  });

  it('GB-GDPR-33-BREACH-72H: enforces 72-hour ICO personal data breach SLA boundary (https://ico.org.uk/for-organisations/advice-for-small-organisations/personal-data-breaches/72-hours-how-to-respond-to-a-personal-data-breach/)', () => {
    const src =
      'https://ico.org.uk/for-organisations/advice-for-small-organisations/personal-data-breaches/72-hours-how-to-respond-to-a-personal-data-breach/';
    const base: WebsiteGovernanceInput = {
      domain: 'portal.co.uk',
      impressum: {
        legalName: 'Portal Scotland Ltd',
        registerNumber: 'SC123456',
        streetAddress: '1 Princes Street, Edinburgh',
        registrationJurisdiction: 'Scotland',
      },
      cookies: { usesNonEssentialTracking: false },
    };
    expect(evaluateCountryCompliance({ ...base, dataProtection: { dataBreachNotifyHours: 72 } }, 'gb').compliant).toBe(true);
    const late = evaluateCountryCompliance({ ...base, dataProtection: { dataBreachNotifyHours: 73 } }, 'gb');
    expect(late.compliant).toBe(false);
    const breachFinding = late.findings.find((f) => f.ruleId === 'GB-GDPR-33-BREACH-72H');
    expect(breachFinding?.passed).toBe(false);
    expect(breachFinding?.sourceUrl).toBe(src);
  });

  it('normalizes case for GB pack selection while rejecting unknown countries', () => {
    const pack = loadCountryPack('GB');
    expect(pack.country).toBe('gb');
    expect(pack.name).toBe('United Kingdom');
    expect(() => loadCountryPack('fr')).toThrowError(UnsupportedCountryError);
  });

  it('IN-DPDP-NOTICE-CONSENT: validates DPDP Rules 2025 independent itemised notice and DPO/contact details (https://www.meity.gov.in/static/uploads/2025/02/f8a8e97a91091543fe19139cac7514a1.pdf)', () => {
    const src = 'https://www.meity.gov.in/static/uploads/2025/02/f8a8e97a91091543fe19139cac7514a1.pdf';
    const incomplete = evaluateCountryCompliance(
      {
        domain: 'shop.example.in',
        hasPrivacyPolicyLink: true,
        hasNoticeAtCollection: false,
        dataProtection: { hasDesignatedDpo: false, dataBreachNotifyHours: 24, cyberIncidentNotifyHours: 4, ictLogRetentionDays: 180 },
      },
      'in',
    );
    expect(incomplete.compliant).toBe(false);
    const finding = incomplete.findings.find((f) => f.ruleId === 'IN-DPDP-NOTICE-CONSENT');
    expect(finding?.passed).toBe(false);
    expect(finding?.sourceUrl).toBe(src);
  });

  it('IN-DPDP-72H-BREACH: enforces 72-hour DPDP Board personal data breach reporting boundary (https://www.meity.gov.in/static/uploads/2025/02/f8a8e97a91091543fe19139cac7514a1.pdf)', () => {
    const src = 'https://www.meity.gov.in/static/uploads/2025/02/f8a8e97a91091543fe19139cac7514a1.pdf';
    const base: WebsiteGovernanceInput = {
      domain: 'fintech.example.in',
      hasPrivacyPolicyLink: true,
      hasNoticeAtCollection: true,
    };
    const ok = evaluateCountryCompliance(
      { ...base, dataProtection: { hasDesignatedDpo: true, dataBreachNotifyHours: 72, cyberIncidentNotifyHours: 6, ictLogRetentionDays: 180 } },
      'in',
    );
    expect(ok.compliant).toBe(true);
    const late = evaluateCountryCompliance(
      { ...base, dataProtection: { hasDesignatedDpo: true, dataBreachNotifyHours: 73, cyberIncidentNotifyHours: 6, ictLogRetentionDays: 180 } },
      'in',
    );
    expect(late.compliant).toBe(false);
    const finding = late.findings.find((f) => f.ruleId === 'IN-DPDP-72H-BREACH');
    expect(finding?.passed).toBe(false);
    expect(finding?.sourceUrl).toBe(src);
  });

  it('IN-CERTIN-70B-6H-INCIDENT: enforces CERT-In 6-hour cyber incident SLA and 180-day ICT log retention (https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf)', () => {
    const src = 'https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf';
    const badLogs = evaluateCountryCompliance(
      {
        domain: 'payments.example.in',
        hasPrivacyPolicyLink: true,
        hasNoticeAtCollection: true,
        dataProtection: { hasDesignatedDpo: true, dataBreachNotifyHours: 48, cyberIncidentNotifyHours: 7, ictLogRetentionDays: 90 },
      },
      'in',
    );
    expect(badLogs.compliant).toBe(false);
    const finding = badLogs.findings.find((f) => f.ruleId === 'IN-CERTIN-70B-6H-INCIDENT');
    expect(finding?.passed).toBe(false);
    expect(finding?.sourceUrl).toBe(src);
  });

  it('normalizes case for IN pack selection while rejecting unknown countries', () => {
    const pack = loadCountryPack('IN');
    expect(pack.country).toBe('in');
    expect(pack.name).toBe('India');
    expect(() => loadCountryPack('zz')).toThrowError(UnsupportedCountryError);
  });
});
