import { createHash } from 'node:crypto';

export type AnswerEngine =
  | 'chatgpt'
  | 'gemini'
  | 'copilot'
  | 'perplexity'
  | 'google_ai_overview';

export type CitationKind = 'brand' | 'competitor' | 'third_party' | 'invalid';

export interface CitationProbeResult {
  rawUrl: string;
  title?: string;
  /** Optional HTTP status returned by a link verifier. */
  httpStatus?: number;
}

export interface AnswerObservation {
  queryId: string;
  queryText: string;
  intentWeight?: number;
  engine: AnswerEngine;
  brandMentioned: boolean;
  /** Ordered list of citations emitted by the engine (1-based rank = index + 1). */
  citations: CitationProbeResult[];
  /** Optional timestamp (ISO-8601) recorded when the engine response was captured. */
  capturedAt?: string;
}

export interface CitationAuditInput {
  targetDomain: string;
  competitorDomains?: string[];
  observations: AnswerObservation[];
}

export interface ClassifiedCitation {
  rawUrl: string;
  canonicalUrl: string | null;
  host: string | null;
  kind: CitationKind;
  rank: number;
  reachable: boolean;
  httpStatus?: number;
}

export interface EngineVisibilityMetrics {
  engine: AnswerEngine;
  observationCount: number;
  mentionCount: number;
  mentionRate: number;
  citationCount: number;
  citedObservationCount: number;
  citationRate: number;
  totalClassifiedCitations: number;
  shareOfVoice: number;
  positionWeightedScore: number;
  unverifiedCitationCount: number;
}

export interface CoverageGap {
  queryId: string;
  queryText: string;
  intentWeight: number;
  enginesWithCompetitorOnly: AnswerEngine[];
  competitorDomainsCited: string[];
  priorityScore: number;
}

export interface CitationAuditReport {
  targetHost: string;
  competitorHosts: string[];
  totalObservations: number;
  overallMentionRate: number;
  overallCitationRate: number;
  overallShareOfVoice: number;
  overallPositionWeightedScore: number;
  unverifiedCitationCount: number;
  invalidCitationCount: number;
  byEngine: EngineVisibilityMetrics[];
  coverageGaps: CoverageGap[];
  topCitedBrandPages: Array<{ url: string; citations: number }>;
  digestSha256: string;
}

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
]);

export function normalizeHost(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) {
    return '';
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    return parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  } catch {
    return '';
  }
}

export function canonicalizeCitationUrl(rawUrl: string): { canonicalUrl: string | null; host: string | null } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { canonicalUrl: null, host: null };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { canonicalUrl: null, host: null };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { canonicalUrl: null, host: null };
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  if (!host || !host.includes('.')) {
    return { canonicalUrl: null, host: null };
  }

  const keptParams: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) {
      return;
    }
    keptParams.push([key, value]);
  });
  keptParams.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));

  const cleanPath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : '/';
  const search = keptParams.length > 0
    ? `?${new URLSearchParams(keptParams).toString()}`
    : '';
  const canonicalUrl = `https://${host}${cleanPath}${search}`;
  return { canonicalUrl, host };
}

function hostMatchesDomain(host: string, domain: string): boolean {
  if (!host || !domain) {
    return false;
  }
  return host === domain || host.endsWith(`.${domain}`);
}

export function classifyCitation(
  probe: CitationProbeResult,
  rank: number,
  targetHost: string,
  competitorHosts: string[],
): ClassifiedCitation {
  const { canonicalUrl, host } = canonicalizeCitationUrl(probe.rawUrl);
  const reachable = probe.httpStatus === undefined
    ? canonicalUrl !== null
    : probe.httpStatus >= 200 && probe.httpStatus < 400;

  if (!canonicalUrl || !host) {
    return {
      rawUrl: probe.rawUrl,
      canonicalUrl: null,
      host: null,
      kind: 'invalid',
      rank,
      reachable: false,
      httpStatus: probe.httpStatus,
    };
  }

  let kind: CitationKind = 'third_party';
  if (hostMatchesDomain(host, targetHost)) {
    kind = 'brand';
  } else if (competitorHosts.some((comp) => hostMatchesDomain(host, comp))) {
    kind = 'competitor';
  }

  return {
    rawUrl: probe.rawUrl,
    canonicalUrl,
    host,
    kind,
    rank,
    reachable,
    httpStatus: probe.httpStatus,
  };
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function computeCitationAuditHash(payload: Omit<CitationAuditReport, 'digestSha256'>): string {
  const canonicalJson = JSON.stringify(payload);
  return createHash('sha256').update(canonicalJson).digest('hex');
}

export function runCitationAudit(input: CitationAuditInput): CitationAuditReport {
  const targetHost = normalizeHost(input.targetDomain);
  if (!targetHost || !targetHost.includes('.')) {
    throw new Error(`Invalid targetDomain: ${input.targetDomain}`);
  }

  const competitorHosts = Array.from(
    new Set((input.competitorDomains ?? []).map(normalizeHost).filter((h) => h && h.includes('.') && h !== targetHost)),
  ).sort();

  const engineBuckets = new Map<AnswerEngine, {
    observations: number;
    mentions: number;
    citedObservations: number;
    brandCitations: number;
    totalClassified: number;
    weightedScoreSum: number;
    unverified: number;
  }>();

  const brandPageCounts = new Map<string, number>();
  const gapBuckets = new Map<string, {
    queryId: string;
    queryText: string;
    intentWeight: number;
    engines: Set<AnswerEngine>;
    competitors: Set<string>;
  }>();

  let totalMentions = 0;
  let totalCitedObs = 0;
  let totalBrandCitations = 0;
  let totalClassifiedCitations = 0;
  let totalWeightedScore = 0;
  let totalUnverified = 0;
  let totalInvalid = 0;

  for (const obs of input.observations) {
    const intentWeight = obs.intentWeight !== undefined && obs.intentWeight > 0 ? obs.intentWeight : 1;
    let bucket = engineBuckets.get(obs.engine);
    if (!bucket) {
      bucket = {
        observations: 0,
        mentions: 0,
        citedObservations: 0,
        brandCitations: 0,
        totalClassified: 0,
        weightedScoreSum: 0,
        unverified: 0,
      };
      engineBuckets.set(obs.engine, bucket);
    }
    bucket.observations += 1;
    if (obs.brandMentioned) {
      bucket.mentions += 1;
      totalMentions += 1;
    }

    const classified = obs.citations.map((probe, idx) =>
      classifyCitation(probe, idx + 1, targetHost, competitorHosts),
    );

    let obsHasBrand = false;
    let obsHasCompetitor = false;
    let obsBestBrandRrp = 0;
    const obsCompetitors: string[] = [];

    for (const c of classified) {
      if (c.kind === 'invalid') {
        totalInvalid += 1;
        totalUnverified += 1;
        bucket.unverified += 1;
        continue;
      }
      if (!c.reachable) {
        totalUnverified += 1;
        bucket.unverified += 1;
      }

      bucket.totalClassified += 1;
      totalClassifiedCitations += 1;

      if (c.kind === 'brand') {
        obsHasBrand = true;
        bucket.brandCitations += 1;
        totalBrandCitations += 1;
        const rrp = 1 / c.rank;
        if (rrp > obsBestBrandRrp) {
          obsBestBrandRrp = rrp;
        }
        if (c.canonicalUrl) {
          brandPageCounts.set(c.canonicalUrl, (brandPageCounts.get(c.canonicalUrl) ?? 0) + 1);
        }
      } else if (c.kind === 'competitor' && c.host) {
        obsHasCompetitor = true;
        obsCompetitors.push(c.host);
      }
    }

    if (obsHasBrand) {
      bucket.citedObservations += 1;
      totalCitedObs += 1;
      bucket.weightedScoreSum += obsBestBrandRrp;
      totalWeightedScore += obsBestBrandRrp;
    } else if (obsHasCompetitor) {
      let gap = gapBuckets.get(obs.queryId);
      if (!gap) {
        gap = {
          queryId: obs.queryId,
          queryText: obs.queryText,
          intentWeight,
          engines: new Set<AnswerEngine>(),
          competitors: new Set<string>(),
        };
        gapBuckets.set(obs.queryId, gap);
      } else if (intentWeight > gap.intentWeight) {
        gap.intentWeight = intentWeight;
      }
      gap.engines.add(obs.engine);
      for (const comp of obsCompetitors) {
        gap.competitors.add(comp);
      }
    }
  }

  const byEngine: EngineVisibilityMetrics[] = Array.from(engineBuckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([engine, b]) => ({
      engine,
      observationCount: b.observations,
      mentionCount: b.mentions,
      mentionRate: b.observations > 0 ? round4(b.mentions / b.observations) : 0,
      citationCount: b.brandCitations,
      citedObservationCount: b.citedObservations,
      citationRate: b.observations > 0 ? round4(b.citedObservations / b.observations) : 0,
      totalClassifiedCitations: b.totalClassified,
      shareOfVoice: b.totalClassified > 0 ? round4(b.brandCitations / b.totalClassified) : 0,
      positionWeightedScore: b.observations > 0 ? round4(b.weightedScoreSum / b.observations) : 0,
      unverifiedCitationCount: b.unverified,
    }));

  const coverageGaps: CoverageGap[] = Array.from(gapBuckets.values())
    .map((g) => {
      const enginesWithCompetitorOnly = Array.from(g.engines).sort();
      const competitorDomainsCited = Array.from(g.competitors).sort();
      return {
        queryId: g.queryId,
        queryText: g.queryText,
        intentWeight: g.intentWeight,
        enginesWithCompetitorOnly,
        competitorDomainsCited,
        priorityScore: round4(enginesWithCompetitorOnly.length * g.intentWeight),
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore || a.queryId.localeCompare(b.queryId));

  const topCitedBrandPages = Array.from(brandPageCounts.entries())
    .map(([url, citations]) => ({ url, citations }))
    .sort((a, b) => b.citations - a.citations || a.url.localeCompare(b.url));

  const totalObservations = input.observations.length;
  const unsignedReport: Omit<CitationAuditReport, 'digestSha256'> = {
    targetHost,
    competitorHosts,
    totalObservations,
    overallMentionRate: totalObservations > 0 ? round4(totalMentions / totalObservations) : 0,
    overallCitationRate: totalObservations > 0 ? round4(totalCitedObs / totalObservations) : 0,
    overallShareOfVoice: totalClassifiedCitations > 0 ? round4(totalBrandCitations / totalClassifiedCitations) : 0,
    overallPositionWeightedScore: totalObservations > 0 ? round4(totalWeightedScore / totalObservations) : 0,
    unverifiedCitationCount: totalUnverified,
    invalidCitationCount: totalInvalid,
    byEngine,
    coverageGaps,
    topCitedBrandPages,
  };

  return {
    ...unsignedReport,
    digestSha256: computeCitationAuditHash(unsignedReport),
  };
}
