import { describe, expect, it } from 'vitest';
import {
  canonicalizeCitationUrl,
  classifyCitation,
  normalizeHost,
  runCitationAudit,
} from './answerEngineCitationAudit';

describe('answerEngineCitationAudit', () => {
  it('normalizes hosts and strips www and schemes', () => {
    expect(normalizeHost('https://www.Example.CO.NZ/services/seo/')).toBe('example.co.nz');
    expect(normalizeHost('sub.example.com.')).toBe('sub.example.com');
    expect(normalizeHost('   ')).toBe('');
  });

  it('canonicalizes URLs by stripping tracking parameters, fragments, and trailing slashes', () => {
    const result = canonicalizeCitationUrl(
      'http://www.example.co.nz/guides/aeo/?utm_source=chatgpt&b=2&gclid=abc&a=1#section',
    );
    expect(result).toEqual({
      canonicalUrl: 'https://example.co.nz/guides/aeo?a=1&b=2',
      host: 'example.co.nz',
    });

    expect(canonicalizeCitationUrl('javascript:alert(1)')).toEqual({
      canonicalUrl: null,
      host: null,
    });
    expect(canonicalizeCitationUrl('not-a-url')).toEqual({
      canonicalUrl: null,
      host: null,
    });
  });

  it('classifies brand subdomains, competitors, third parties, and invalid/unreachable citations', () => {
    expect(
      classifyCitation(
        { rawUrl: 'https://blog.acme.co.nz/post/', httpStatus: 200 },
        1,
        'acme.co.nz',
        ['rival.co.nz'],
      ),
    ).toMatchObject({
      kind: 'brand',
      host: 'blog.acme.co.nz',
      canonicalUrl: 'https://blog.acme.co.nz/post',
      reachable: true,
    });

    expect(
      classifyCitation(
        { rawUrl: 'https://www.rival.co.nz/offer', httpStatus: 404 },
        2,
        'acme.co.nz',
        ['rival.co.nz'],
      ),
    ).toMatchObject({
      kind: 'competitor',
      reachable: false,
      httpStatus: 404,
    });

    expect(
      classifyCitation(
        { rawUrl: 'https://docs.authority.org/spec' },
        3,
        'acme.co.nz',
        ['rival.co.nz'],
      ),
    ).toMatchObject({
      kind: 'third_party',
      reachable: true,
    });

    expect(
      classifyCitation({ rawUrl: 'ftp://invalid.example.com/file' }, 1, 'acme.co.nz', []),
    ).toMatchObject({
      kind: 'invalid',
      reachable: false,
    });
  });

  it('computes multi-engine visibility metrics, coverage gaps, and deterministic SHA-256 digest', () => {
    const input = {
      targetDomain: 'https://www.acme.co.nz',
      competitorDomains: ['rival.co.nz', 'other-rival.nz', 'acme.co.nz'],
      observations: [
        {
          queryId: 'q-seo',
          queryText: 'best technical seo agency',
          intentWeight: 2,
          engine: 'chatgpt' as const,
          brandMentioned: true,
          citations: [
            { rawUrl: 'https://www.acme.co.nz/services/seo/?utm_source=openai', httpStatus: 200 },
            { rawUrl: 'https://rival.co.nz/seo', httpStatus: 200 },
          ],
        },
        {
          queryId: 'q-seo',
          queryText: 'best technical seo agency',
          intentWeight: 2,
          engine: 'gemini' as const,
          brandMentioned: false,
          citations: [
            { rawUrl: 'https://rival.co.nz/seo', httpStatus: 200 },
            { rawUrl: 'https://docs.google.com/search', httpStatus: 200 },
            { rawUrl: 'bad-url', httpStatus: 0 },
          ],
        },
        {
          queryId: 'q-ai',
          queryText: 'custom ai automation partner',
          intentWeight: 3,
          engine: 'copilot' as const,
          brandMentioned: false,
          citations: [
            { rawUrl: 'https://other-rival.nz/ai', httpStatus: 200 },
            { rawUrl: 'https://www.acme.co.nz/services/ai/', httpStatus: 404 },
          ],
        },
        {
          queryId: 'q-ai',
          queryText: 'custom ai automation partner',
          intentWeight: 3,
          engine: 'perplexity' as const,
          brandMentioned: true,
          citations: [
            { rawUrl: 'https://rival.co.nz/ai-apps', httpStatus: 200 },
          ],
        },
      ],
    };

    const report1 = runCitationAudit(input);
    const report2 = runCitationAudit(input);

    expect(report1.digestSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(report1.digestSha256).toBe(report2.digestSha256);
    expect(report1.competitorHosts).toEqual(['other-rival.nz', 'rival.co.nz']);
    expect(report1.totalObservations).toBe(4);
    expect(report1.overallMentionRate).toBe(0.5);
    expect(report1.overallCitationRate).toBe(0.5);
    // Brand citations = 2 (chatgpt rank 1 + copilot rank 2); total valid = 7
    expect(report1.overallShareOfVoice).toBeCloseTo(2 / 7, 4);
    // Weighted score = (1.0 + 0 + 0.5 + 0) / 4 = 0.375
    expect(report1.overallPositionWeightedScore).toBe(0.375);
    expect(report1.invalidCitationCount).toBe(1);
    expect(report1.unverifiedCitationCount).toBe(2);

    expect(report1.topCitedBrandPages).toEqual([
      { url: 'https://acme.co.nz/services/ai', citations: 1 },
      { url: 'https://acme.co.nz/services/seo', citations: 1 },
    ]);

    expect(report1.coverageGaps).toEqual([
      {
        queryId: 'q-ai',
        queryText: 'custom ai automation partner',
        intentWeight: 3,
        enginesWithCompetitorOnly: ['perplexity'],
        competitorDomainsCited: ['rival.co.nz'],
        priorityScore: 3,
      },
      {
        queryId: 'q-seo',
        queryText: 'best technical seo agency',
        intentWeight: 2,
        enginesWithCompetitorOnly: ['gemini'],
        competitorDomainsCited: ['rival.co.nz'],
        priorityScore: 2,
      },
    ]);

    const chatgpt = report1.byEngine.find((e) => e.engine === 'chatgpt');
    expect(chatgpt).toMatchObject({
      observationCount: 1,
      mentionRate: 1,
      citationRate: 1,
      shareOfVoice: 0.5,
      positionWeightedScore: 1,
      unverifiedCitationCount: 0,
    });
  });

  it('rejects invalid target domains and handles empty observation lists cleanly', () => {
    expect(() => runCitationAudit({ targetDomain: 'localhost', observations: [] })).toThrow(
      /Invalid targetDomain/,
    );
    const empty = runCitationAudit({ targetDomain: 'acme.co.nz', observations: [] });
    expect(empty.totalObservations).toBe(0);
    expect(empty.overallShareOfVoice).toBe(0);
    expect(empty.coverageGaps).toEqual([]);
    expect(empty.digestSha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
