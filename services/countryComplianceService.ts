/**
 * Country Compliance Pack Loader & Evaluator
 * Evaluates website governance, disclosure, consent, and data-protection signals
 * against data-driven statutory rules loaded from packs/<country>/rules.json.
 */

import dePackData from '../packs/de/rules.json';
import gbPackData from '../packs/gb/rules.json';
import inPackData from '../packs/in/rules.json';
import nlPackData from '../packs/nl/rules.json';
import sgPackData from '../packs/sg/rules.json';
import usPackData from '../packs/us/rules.json';
import watchLatestData from '../watch/latest.json';

export type SupportedCountry = 'us' | 'de' | 'nl' | 'sg' | 'gb' | 'in';

export interface CountryRule {
  id: string;
  decides: string;
  values: Record<string, unknown>;
  source_url: string;
  checked_on: string;
}

export interface CountryPack {
  country: string;
  name: string;
  rules_as_of: string;
  rules: CountryRule[];
}

export interface WebsiteGovernanceInput {
  domain: string;
  isCommercialDigitalService?: boolean;
  isLegalEntity?: boolean;
  sellsOnlineServices?: boolean;
  displaysGstInclusivePrices?: boolean;
  hasPrivacyPolicyLink?: boolean;
  hasNoticeAtCollection?: boolean;
  sellsOrSharesPersonalInfo?: boolean;
  hasDoNotSellOrShareLink?: boolean;
  supportsAnnualDisclosureRequests?: number;
  impressum?: {
    legalName?: string;
    streetAddress?: string;
    email?: string;
    phone?: string;
    legalForm?: string;
    authorizedRepresentative?: string;
    registerNumber?: string;
    vatId?: string;
    registrationJurisdiction?: string;
  };
  cookies?: {
    usesNonEssentialTracking?: boolean;
    hasPriorGdprConsent?: boolean;
  };
  dataProtection?: {
    automatedProcessingStaffCount?: number;
    requiresDpiaArt35?: boolean;
    commercialTransferOrMarketResearch?: boolean;
    hasDesignatedDpo?: boolean;
    dataBreachNotifyHours?: number;
    cyberIncidentNotifyHours?: number;
    ictLogRetentionDays?: number;
  };
}

export interface RuleCheckFinding {
  ruleId: string;
  passed: boolean;
  summary: string;
  sourceUrl: string;
}

export interface WatchSourceEntry {
  country: string;
  rule_ids: string[];
  content_sha256: string | null;
  last_changed_on: string | null;
  last_checked_on: string;
  status: string;
  lines?: string[];
  error?: string;
}

export interface WatchLatestState {
  checked_on: string;
  sources: Record<string, WatchSourceEntry>;
}

export interface ComplianceEvaluationOptions {
  timeZone?: string;
  watchLatest?: WatchLatestState;
}

export interface CountryComplianceReport {
  country: SupportedCountry;
  countryName: string;
  rulesAsOf: string;
  domain: string;
  compliant: boolean;
  findings: RuleCheckFinding[];
  passedCount: number;
  failedCount: number;
  timeZone: string;
  staleSourceWarnings: string[];
}

export class UnsupportedCountryError extends Error {
  constructor(country: string) {
    super(`Unsupported country pack "${country}". Supported countries: us, de, nl, sg, gb, in.`);
    this.name = 'UnsupportedCountryError';
  }
}

export class InvalidComplianceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidComplianceInputError';
  }
}

const COUNTRY_PACKS: Record<SupportedCountry, CountryPack> = {
  us: usPackData as CountryPack,
  de: dePackData as CountryPack,
  nl: nlPackData as CountryPack,
  sg: sgPackData as CountryPack,
  gb: gbPackData as CountryPack,
  in: inPackData as CountryPack,
};

/**
 * Loads the statutory compliance rules pack for the explicitly selected country.
 * Defaults to "us" (baseline rules); throws UnsupportedCountryError for unknown codes.
 */
export function loadCountryPack(country: string = 'us'): CountryPack {
  if (typeof country !== 'string' || !country.trim()) {
    throw new UnsupportedCountryError(String(country ?? ''));
  }

  const normalized = country.trim().toLowerCase() as SupportedCountry;
  const pack = COUNTRY_PACKS[normalized];
  if (!pack || !Array.isArray(pack.rules) || pack.rules.length === 0) {
    throw new UnsupportedCountryError(country);
  }

  return pack;
}

function getRule(pack: CountryPack, ruleId: string): CountryRule {
  const rule = pack.rules.find((item) => item.id === ruleId);
  if (!rule) {
    throw new InvalidComplianceInputError(`Missing rule "${ruleId}" in country pack "${pack.country}".`);
  }
  return rule;
}

function evaluateUsPack(pack: CountryPack, input: WebsiteGovernanceInput): RuleCheckFinding[] {
  const noticeRule = getRule(pack, 'US-CCPA-NOTICE-COLLECTION');
  const rightToKnowRule = getRule(pack, 'US-CCPA-RIGHT-TO-KNOW');

  const needPrivacyLink = Boolean(noticeRule.values.require_privacy_policy_link);
  const needNoticeAtCollection = Boolean(noticeRule.values.require_notice_at_collection);
  const needOptOutWhenSelling = Boolean(noticeRule.values.require_opt_out_when_selling_or_sharing);

  const missingNoticeItems: string[] = [];
  if (needPrivacyLink && !input.hasPrivacyPolicyLink) missingNoticeItems.push('privacy policy link');
  if (needNoticeAtCollection && !input.hasNoticeAtCollection) missingNoticeItems.push('notice at collection');
  if (needOptOutWhenSelling && input.sellsOrSharesPersonalInfo && !input.hasDoNotSellOrShareLink) {
    missingNoticeItems.push('Do Not Sell or Share link');
  }

  const requiredFreeRequests = Number(rightToKnowRule.values.free_requests_per_year ?? 2);
  const supportedRequests = input.supportsAnnualDisclosureRequests ?? requiredFreeRequests;
  const disclosureOk = supportedRequests >= requiredFreeRequests;

  return [
    {
      ruleId: noticeRule.id,
      passed: missingNoticeItems.length === 0,
      summary:
        missingNoticeItems.length === 0
          ? 'CCPA Notice at Collection and Privacy Policy disclosures present.'
          : `Missing CCPA notice elements: ${missingNoticeItems.join(', ')}.`,
      sourceUrl: noticeRule.source_url,
    },
    {
      ruleId: rightToKnowRule.id,
      passed: disclosureOk,
      summary: disclosureOk
        ? `Supports >= ${requiredFreeRequests} free annual Right to Know requests.`
        : `Supports ${supportedRequests} annual free requests; CCPA requires at least ${requiredFreeRequests}.`,
      sourceUrl: rightToKnowRule.source_url,
    },
  ];
}

function evaluateDePack(pack: CountryPack, input: WebsiteGovernanceInput): RuleCheckFinding[] {
  const ddgRule = getRule(pack, 'DE-DDG-5-IMPRESSUM');
  const ttddgRule = getRule(pack, 'DE-TDDDG-25-CONSENT');
  const bdsgRule = getRule(pack, 'DE-BDSG-38-DPO');

  const isCommercial = input.isCommercialDigitalService !== false;
  const imp = input.impressum ?? {};
  const missingImpressum: string[] = [];

  if (isCommercial && Boolean(ddgRule.values.applies_to_commercial_digital_service)) {
    if (!imp.legalName?.trim()) missingImpressum.push('legalName');
    if (!imp.streetAddress?.trim()) missingImpressum.push('streetAddress');
    if (!imp.email?.trim()) missingImpressum.push('email');
    if (input.isLegalEntity) {
      if (!imp.legalForm?.trim()) missingImpressum.push('legalForm');
      if (!imp.authorizedRepresentative?.trim()) missingImpressum.push('authorizedRepresentative');
    }
  }

  const usesNonEssential = Boolean(input.cookies?.usesNonEssentialTracking);
  const hasPriorConsent = Boolean(input.cookies?.hasPriorGdprConsent);
  const requirePriorConsent = Boolean(ttddgRule.values.require_prior_consent_for_non_essential);
  const consentOk = !requirePriorConsent || !usesNonEssential || hasPriorConsent;

  const staffThreshold = Number(bdsgRule.values.automated_processing_staff_threshold ?? 20);
  const staffCount = input.dataProtection?.automatedProcessingStaffCount ?? 0;
  const requiresDpia = Boolean(input.dataProtection?.requiresDpiaArt35) && Boolean(bdsgRule.values.always_required_if_dpia_art35);
  const commercialResearch =
    Boolean(input.dataProtection?.commercialTransferOrMarketResearch) &&
    Boolean(bdsgRule.values.always_required_if_commercial_transfer_or_market_research);
  const dpoMandatory = staffCount >= staffThreshold || requiresDpia || commercialResearch;
  const dpoOk = !dpoMandatory || Boolean(input.dataProtection?.hasDesignatedDpo);

  return [
    {
      ruleId: ddgRule.id,
      passed: missingImpressum.length === 0,
      summary:
        missingImpressum.length === 0
          ? '§ 5 DDG Impressum disclosures satisfied.'
          : `Missing § 5 DDG Impressum disclosures: ${missingImpressum.join(', ')}.`,
      sourceUrl: ddgRule.source_url,
    },
    {
      ruleId: ttddgRule.id,
      passed: consentOk,
      summary: consentOk
        ? '§ 25 TDDDG terminal-storage consent satisfied.'
        : 'Non-essential cookies or tracking active without prior GDPR consent (§ 25 Abs. 1 TDDDG).',
      sourceUrl: ttddgRule.source_url,
    },
    {
      ruleId: bdsgRule.id,
      passed: dpoOk,
      summary: dpoOk
        ? `§ 38 BDSG DPO requirement satisfied (staff=${staffCount}, threshold=${staffThreshold}).`
        : `Designated Data Protection Officer required under § 38 BDSG (staff=${staffCount}, threshold=${staffThreshold}).`,
      sourceUrl: bdsgRule.source_url,
    },
  ];
}

function evaluateNlPack(pack: CountryPack, input: WebsiteGovernanceInput): RuleCheckFinding[] {
  const disclosureRule = getRule(pack, 'NL-BW-3-15D-DISCLOSURE');
  const cookieRule = getRule(pack, 'NL-TW-11-7A-COOKIES');
  const datalekRule = getRule(pack, 'NL-AVG-33-DATALEK-72H');

  const isCommercial = input.isCommercialDigitalService !== false;
  const imp = input.impressum ?? {};
  const missingDisclosure: string[] = [];

  if (isCommercial && Boolean(disclosureRule.values.applies_to_commercial_digital_service)) {
    if (!imp.legalName?.trim()) missingDisclosure.push('legalName');
    if (!imp.streetAddress?.trim()) missingDisclosure.push('streetAddress');
    if (!imp.email?.trim()) missingDisclosure.push('email');
    if (!imp.phone?.trim()) missingDisclosure.push('phone');
    if (!imp.registerNumber?.trim()) missingDisclosure.push('registerNumber');
    if (input.sellsOnlineServices && !imp.vatId?.trim()) {
      missingDisclosure.push('vatId');
    }
  }

  const usesNonEssential = Boolean(input.cookies?.usesNonEssentialTracking);
  const hasPriorConsent = Boolean(input.cookies?.hasPriorGdprConsent);
  const requirePriorConsent = Boolean(cookieRule.values.require_prior_consent_for_non_essential);
  const consentOk = !requirePriorConsent || !usesNonEssential || hasPriorConsent;

  const maxHours = Number(datalekRule.values.max_notification_hours ?? 72);
  const notifyHours = input.dataProtection?.dataBreachNotifyHours;
  const slaOk = notifyHours !== undefined && notifyHours > 0 && notifyHours <= maxHours;

  return [
    {
      ruleId: disclosureRule.id,
      passed: missingDisclosure.length === 0,
      summary:
        missingDisclosure.length === 0
          ? 'Art. 3:15d BW & KvK website identity disclosures satisfied.'
          : `Missing Dutch website disclosures: ${missingDisclosure.join(', ')}.`,
      sourceUrl: disclosureRule.source_url,
    },
    {
      ruleId: cookieRule.id,
      passed: consentOk,
      summary: consentOk
        ? 'Telecommunicatiewet Art. 11.7a cookie consent satisfied.'
        : 'Non-essential tracking cookies active without prior consent (Telecommunicatiewet Art. 11.7a).',
      sourceUrl: cookieRule.source_url,
    },
    {
      ruleId: datalekRule.id,
      passed: slaOk,
      summary: slaOk
        ? `Autoriteit Persoonsgegevens breach notification SLA (${notifyHours}h) <= ${maxHours}h.`
        : `Missing or exceeded AP breach notification SLA (must be <= ${maxHours}h, got ${notifyHours ?? 'unset'}).`,
      sourceUrl: datalekRule.source_url,
    },
  ];
}

function evaluateSgPack(pack: CountryPack, input: WebsiteGovernanceInput): RuleCheckFinding[] {
  const accountabilityRule = getRule(pack, 'SG-PDPA-ACCOUNTABILITY-DPO');
  const gstRule = getRule(pack, 'SG-IRAS-GST-PRICE-DISPLAY');
  const breachRule = getRule(pack, 'SG-PDPA-26D-BREACH-72H');

  const missingPdpa: string[] = [];
  if (Boolean(accountabilityRule.values.require_designated_dpo) && !input.dataProtection?.hasDesignatedDpo) {
    missingPdpa.push('hasDesignatedDpo');
  }
  if (Boolean(accountabilityRule.values.require_privacy_policy_link) && !input.hasPrivacyPolicyLink) {
    missingPdpa.push('hasPrivacyPolicyLink');
  }
  if (Boolean(accountabilityRule.values.require_notice_at_collection) && !input.hasNoticeAtCollection) {
    missingPdpa.push('hasNoticeAtCollection');
  }

  const sellsOnline = Boolean(input.sellsOnlineServices);
  const requireInclusive = Boolean(gstRule.values.require_gst_inclusive_display);
  const gstOk = !sellsOnline || !requireInclusive || Boolean(input.displaysGstInclusivePrices);

  const maxHours = Number(breachRule.values.max_notification_hours ?? 72);
  const notifyHours = input.dataProtection?.dataBreachNotifyHours;
  const breachOk = notifyHours !== undefined && notifyHours > 0 && notifyHours <= maxHours;

  return [
    {
      ruleId: accountabilityRule.id,
      passed: missingPdpa.length === 0,
      summary:
        missingPdpa.length === 0
          ? 'SG PDPA Accountability (DPO) and Notification disclosures satisfied.'
          : `Missing SG PDPA obligations: ${missingPdpa.join(', ')}.`,
      sourceUrl: accountabilityRule.source_url,
    },
    {
      ruleId: gstRule.id,
      passed: gstOk,
      summary: gstOk
        ? 'IRAS GST-inclusive website price display requirement satisfied.'
        : 'Website selling online in SG must display GST-inclusive prices (e.g. $109 w/GST).',
      sourceUrl: gstRule.source_url,
    },
    {
      ruleId: breachRule.id,
      passed: breachOk,
      summary: breachOk
        ? `PDPC 3-day breach notification SLA (${notifyHours}h) <= ${maxHours}h.`
        : `Missing or exceeded PDPC breach SLA (must be <= ${maxHours}h, got ${notifyHours ?? 'unset'}).`,
      sourceUrl: breachRule.source_url,
    },
  ];
}

function evaluateGbPack(pack: CountryPack, input: WebsiteGovernanceInput): RuleCheckFinding[] {
  const disclosureRule = getRule(pack, 'GB-COMPANIES-DISCLOSURE');
  const cookieRule = getRule(pack, 'GB-PECR-REG6-COOKIES');
  const breachRule = getRule(pack, 'GB-GDPR-33-BREACH-72H');

  const isCommercial = input.isCommercialDigitalService !== false;
  const imp = input.impressum ?? {};
  const missingDisclosure: string[] = [];
  if (isCommercial && Boolean(disclosureRule.values.applies_to_commercial_digital_service)) {
    if (!imp.legalName?.trim()) missingDisclosure.push('legalName');
    if (!imp.registerNumber?.trim()) missingDisclosure.push('registerNumber');
    if (!imp.streetAddress?.trim()) missingDisclosure.push('streetAddress');
    const validJurs = (disclosureRule.values.valid_jurisdictions as string[] | undefined) ?? [];
    if (!imp.registrationJurisdiction?.trim() || (validJurs.length > 0 && !validJurs.includes(imp.registrationJurisdiction.trim()))) {
      missingDisclosure.push('registrationJurisdiction');
    }
  }

  const usesNonEssential = Boolean(input.cookies?.usesNonEssentialTracking);
  const hasPriorConsent = Boolean(input.cookies?.hasPriorGdprConsent);
  const requirePriorConsent = Boolean(cookieRule.values.require_prior_consent_for_non_essential);
  const consentOk = !requirePriorConsent || !usesNonEssential || hasPriorConsent;

  const maxHours = Number(breachRule.values.max_notification_hours ?? 72);
  const notifyHours = input.dataProtection?.dataBreachNotifyHours;
  const slaOk = notifyHours !== undefined && notifyHours > 0 && notifyHours <= maxHours;

  return [
    {
      ruleId: disclosureRule.id,
      passed: missingDisclosure.length === 0,
      summary:
        missingDisclosure.length === 0
          ? 'UK limited company website disclosures (GOV.UK) satisfied.'
          : `Missing UK website company disclosures: ${missingDisclosure.join(', ')}.`,
      sourceUrl: disclosureRule.source_url,
    },
    {
      ruleId: cookieRule.id,
      passed: consentOk,
      summary: consentOk
        ? 'UK PECR Regulation 6 cookie consent satisfied.'
        : 'Non-essential cookies active without prior active user consent (PECR Regulation 6).',
      sourceUrl: cookieRule.source_url,
    },
    {
      ruleId: breachRule.id,
      passed: slaOk,
      summary: slaOk
        ? `ICO personal data breach notification SLA (${notifyHours}h) <= ${maxHours}h.`
        : `Missing or exceeded ICO breach notification SLA (must be <= ${maxHours}h, got ${notifyHours ?? 'unset'}).`,
      sourceUrl: breachRule.source_url,
    },
  ];
}

function evaluateInPack(pack: CountryPack, input: WebsiteGovernanceInput): RuleCheckFinding[] {
  const noticeRule = getRule(pack, 'IN-DPDP-NOTICE-CONSENT');
  const breachRule = getRule(pack, 'IN-DPDP-72H-BREACH');
  const certInRule = getRule(pack, 'IN-CERTIN-70B-6H-INCIDENT');

  const missingNotice: string[] = [];
  if (Boolean(noticeRule.values.require_privacy_policy_link) && !input.hasPrivacyPolicyLink) {
    missingNotice.push('privacy policy link');
  }
  if (Boolean(noticeRule.values.require_notice_at_collection) && !input.hasNoticeAtCollection) {
    missingNotice.push('itemised notice at collection');
  }
  if (Boolean(noticeRule.values.require_designated_dpo) && !input.dataProtection?.hasDesignatedDpo) {
    missingNotice.push('designated DPO/contact point');
  }

  const maxDpdpHours = Number(breachRule.values.max_notification_hours ?? 72);
  const dpdpHours = input.dataProtection?.dataBreachNotifyHours;
  const dpdpBreachOk = dpdpHours !== undefined && dpdpHours > 0 && dpdpHours <= maxDpdpHours;

  const maxCertInHours = Number(certInRule.values.max_incident_notify_hours ?? 6);
  const minLogDays = Number(certInRule.values.min_ict_log_retention_days ?? 180);
  const certInHours = input.dataProtection?.cyberIncidentNotifyHours;
  const logDays = input.dataProtection?.ictLogRetentionDays;
  const certInOk =
    certInHours !== undefined &&
    certInHours > 0 &&
    certInHours <= maxCertInHours &&
    logDays !== undefined &&
    logDays >= minLogDays;

  return [
    {
      ruleId: noticeRule.id,
      passed: missingNotice.length === 0,
      summary:
        missingNotice.length === 0
          ? 'India DPDP Rules 2025 Rule 3 notice and DPO contact disclosures satisfied.'
          : `Missing DPDP Rules 2025 notice elements: ${missingNotice.join(', ')}.`,
      sourceUrl: noticeRule.source_url,
    },
    {
      ruleId: breachRule.id,
      passed: dpdpBreachOk,
      summary: dpdpBreachOk
        ? `DPDP Board personal data breach SLA (${dpdpHours}h) <= ${maxDpdpHours}h.`
        : `Missing or exceeded DPDP 72h breach intimation SLA (got ${dpdpHours ?? 'unset'}h).`,
      sourceUrl: breachRule.source_url,
    },
    {
      ruleId: certInRule.id,
      passed: certInOk,
      summary: certInOk
        ? `CERT-In Sec 70B cyber incident SLA (${certInHours}h <= ${maxCertInHours}h) and log retention (${logDays}d >= ${minLogDays}d) satisfied.`
        : `CERT-In Sec 70B requires <= ${maxCertInHours}h notify (got ${certInHours ?? 'unset'}h) and >= ${minLogDays}d ICT logs in India (got ${logDays ?? 'unset'}d).`,
      sourceUrl: certInRule.source_url,
    },
  ];
}

function resolveTimeZone(explicitTimeZone?: string): string {
  if (explicitTimeZone?.trim()) {
    return explicitTimeZone.trim();
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function findStaleSourceWarnings(pack: CountryPack, watchLatest: WatchLatestState): string[] {
  const entries = Object.entries(watchLatest?.sources ?? {});
  if (entries.length === 0) {
    return [];
  }

  const warnings: string[] = [];
  const seen = new Set<string>();

  for (const rule of pack.rules) {
    const ruleCheckedOn = rule.checked_on || pack.rules_as_of;
    for (const [sourceUrl, entry] of entries) {
      const matchesRule =
        sourceUrl === rule.source_url ||
        (Array.isArray(entry.rule_ids) && entry.rule_ids.includes(rule.id));
      if (!matchesRule) {
        continue;
      }
      if (entry.last_changed_on && ruleCheckedOn && entry.last_changed_on > ruleCheckedOn) {
        const key = `${rule.id}|${sourceUrl}|${entry.last_changed_on}`;
        if (!seen.has(key)) {
          seen.add(key);
          warnings.push(
            `${rule.id}: official source (${sourceUrl}) changed on ${entry.last_changed_on}, newer than rule checked_on ${ruleCheckedOn}.`,
          );
        }
      }
    }
  }

  return warnings;
}

/**
 * Evaluates a website governance profile against the selected country's statutory pack.
 */
export function evaluateCountryCompliance(
  input: WebsiteGovernanceInput,
  country: string = 'us',
  options?: ComplianceEvaluationOptions,
): CountryComplianceReport {
  if (!input || typeof input !== 'object' || !input.domain?.trim()) {
    throw new InvalidComplianceInputError('A non-empty domain is required for compliance evaluation.');
  }

  const staffCount = input.dataProtection?.automatedProcessingStaffCount;
  if (staffCount !== undefined && (!Number.isFinite(staffCount) || staffCount < 0)) {
    throw new InvalidComplianceInputError('automatedProcessingStaffCount must be a non-negative finite number.');
  }

  const notifyHours = input.dataProtection?.dataBreachNotifyHours;
  if (notifyHours !== undefined && (!Number.isFinite(notifyHours) || notifyHours <= 0)) {
    throw new InvalidComplianceInputError('dataBreachNotifyHours must be a positive finite number.');
  }

  const pack = loadCountryPack(country);
  let findings: RuleCheckFinding[];
  if (pack.country === 'de') {
    findings = evaluateDePack(pack, input);
  } else if (pack.country === 'nl') {
    findings = evaluateNlPack(pack, input);
  } else if (pack.country === 'sg') {
    findings = evaluateSgPack(pack, input);
  } else if (pack.country === 'gb') {
    findings = evaluateGbPack(pack, input);
  } else if (pack.country === 'in') {
    findings = evaluateInPack(pack, input);
  } else {
    findings = evaluateUsPack(pack, input);
  }

  const passedCount = findings.filter((item) => item.passed).length;
  const failedCount = findings.length - passedCount;
  const watchState = options?.watchLatest ?? (watchLatestData as unknown as WatchLatestState);

  return {
    country: pack.country as SupportedCountry,
    countryName: pack.name,
    rulesAsOf: pack.rules_as_of,
    domain: input.domain.trim().toLowerCase(),
    compliant: failedCount === 0,
    findings,
    passedCount,
    failedCount,
    timeZone: resolveTimeZone(options?.timeZone),
    staleSourceWarnings: findStaleSourceWarnings(pack, watchState),
  };
}
