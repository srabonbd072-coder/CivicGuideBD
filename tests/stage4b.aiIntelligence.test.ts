import assert from 'node:assert/strict';
import http from 'node:http';
import { createApiApp } from '../server.ts';
import { verifyGeneratedNumericClaims } from '../src/server/groundingGuard.ts';
import {
  KnowledgeRepository,
  type KnowledgeCollectionAdapter,
} from '../src/server/knowledgeRepository.ts';
import {
  classifyGuidanceIntent,
  detectServiceId,
  evaluateFreshnessAndConflicts,
  evaluateRuleEngine,
  expandQueryForMatching,
  rankServiceCandidates,
} from '../src/server/reasoningEngine.ts';
import {
  APPLICATION_STEPS,
  DOCUMENTS,
  ELIGIBILITY_RULES,
  GOVERNMENT_OFFICES,
  GOVERNMENT_SERVICES,
  OFFICIAL_SOURCES,
  SERVICE_FAQS,
} from '../src/shared/knowledgeBaseSeed.ts';
import type {
  KnowledgeBaseSnapshot,
  KnowledgeCollectionName,
  RawDocumentRecord,
} from '../src/shared/knowledgeValidators.ts';
import type { GovernmentService, OfficialSource } from '../src/shared/types.ts';
import { STAGE_4B_EVAL_DATASET, type EvalCategory } from './eval/stage4b.evalDataset.ts';

function cloneRawSeed(): Record<KnowledgeCollectionName, RawDocumentRecord[]> {
  return {
    government_services: structuredClone(GOVERNMENT_SERVICES).map((d) => ({ docId: d.id, data: d })),
    documents: structuredClone(DOCUMENTS).map((d) => ({ docId: d.id, data: d })),
    government_offices: structuredClone(GOVERNMENT_OFFICES).map((d) => ({ docId: d.id, data: d })),
    official_sources: structuredClone(OFFICIAL_SOURCES).map((d) => ({ docId: d.id, data: d })),
    eligibility_rules: structuredClone(ELIGIBILITY_RULES).map((d) => ({ docId: d.id, data: d })),
    application_steps: structuredClone(APPLICATION_STEPS).map((d) => ({ docId: d.id, data: d })),
    faqs: structuredClone(SERVICE_FAQS).map((d) => ({ docId: d.id, data: d })),
  };
}

class MemoryAdapter implements KnowledgeCollectionAdapter {
  public shouldFail = false;
  constructor(private store: Record<KnowledgeCollectionName, RawDocumentRecord[]>) {}
  async listCollection(name: KnowledgeCollectionName): Promise<RawDocumentRecord[]> {
    if (this.shouldFail) throw new Error('Simulated Firestore outage');
    return structuredClone(this.store[name] ?? []);
  }
}

const silentLogger = { warn: () => {}, error: () => {} };

async function withServer(app: ReturnType<typeof createApiApp>, fn: (baseUrl: string) => Promise<void>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeSeedSnapshot(): KnowledgeBaseSnapshot {
  return {
    services: [...structuredClone(GOVERNMENT_SERVICES)],
    documents: [...structuredClone(DOCUMENTS)],
    offices: [...structuredClone(GOVERNMENT_OFFICES)],
    sources: [...structuredClone(OFFICIAL_SOURCES)],
    rules: [...structuredClone(ELIGIBILITY_RULES)],
    steps: [...structuredClone(APPLICATION_STEPS)],
    faqs: [...structuredClone(SERVICE_FAQS)],
    meta: {
      dataSource: 'repository',
      fetchedAt: '2026-12-28T00:00:00.000Z',
      skippedInvalidCount: 0,
      invalidDocuments: [],
      collectionCounts: {
        government_services: GOVERNMENT_SERVICES.length,
        documents: DOCUMENTS.length,
        government_offices: GOVERNMENT_OFFICES.length,
        official_sources: OFFICIAL_SOURCES.length,
        eligibility_rules: ELIGIBILITY_RULES.length,
        application_steps: APPLICATION_STEPS.length,
        faqs: SERVICE_FAQS.length,
      },
    },
  };
}

const TESTS: Array<{ name: string; fn: () => Promise<void> | void }> = [];
function test(name: string, fn: () => Promise<void> | void) {
  TESTS.push({ name, fn });
}

// 1. Synthetic 43-case benchmark evaluation
test('S4B-EVAL-01: Synthetic 43-case benchmark passes all target categories with measured metrics', () => {
  const snapshot = makeSeedSnapshot();
  const stats = new Map<EvalCategory, { total: number; pass: number }>();
  const failures: string[] = [];

  for (const c of STAGE_4B_EVAL_DATASET) {
    const res = evaluateRuleEngine(
      {
        query: c.query,
        language: c.language,
        slots: c.slots,
        referenceDate: new Date('2026-12-28T00:00:00.000Z'),
      },
      snapshot
    ).response;

    const entry = stats.get(c.category) ?? { total: 0, pass: 0 };
    entry.total += 1;

    let ok = false;
    if (c.expected.kind === 'service') {
      ok = res.detected_service_id === c.expected.serviceId;
      if (ok && c.expected.expectFollowUp !== undefined) {
        ok = (res.status === 'needs_followup') === c.expected.expectFollowUp;
      }
    } else if (c.expected.kind === 'clarification') {
      ok = res.status === 'needs_clarification';
      if (ok && c.expected.expectedCandidateIds) {
        const gotIds = new Set((res.ambiguous_candidates ?? []).map((x) => x.id));
        ok = c.expected.expectedCandidateIds.every((id) => gotIds.has(id));
      }
    } else if (c.expected.kind === 'unverified') {
      ok = res.status === 'unverified' && res.detected_service_id === null;
    }

    if (ok) {
      entry.pass += 1;
    } else {
      failures.push(
        `${c.id} [${c.category}] status=${res.status} svc=${res.detected_service_id} cands=${(res.ambiguous_candidates ?? []).map((x) => x.id).join(',')} | ${c.query}`
      );
    }
    stats.set(c.category, entry);
  }

  console.log('\n--- STAGE 4B SYNTHETIC EVALUATION SUMMARY ---');
  let total = 0;
  let passed = 0;
  for (const [cat, s] of stats.entries()) {
    total += s.total;
    passed += s.pass;
    const pct = ((s.pass / s.total) * 100).toFixed(1);
    console.log(`  ${cat}: ${s.pass}/${s.total} (${pct}%)`);
  }
  console.log(`  TOTAL: ${passed}/${total} (${((passed / total) * 100).toFixed(1)}%)`);
  console.log('---------------------------------------------\n');

  if (failures.length > 0) {
    assert.fail(`Evaluation failures (${failures.length}):\n${failures.join('\n')}`);
  }
});

// 2. Banglish / Unicode / typo normalization respects Admin deletions (zero resurrection)
test('S4B-NORM-02: Banglish/Unicode normalization never resurrects deleted services', async () => {
  const store = cloneRawSeed();
  store.government_services = store.government_services.filter((r) => r.docId !== 'land-mutation');
  const repo = new KnowledgeRepository({ adapter: new MemoryAdapter(store), logger: silentLogger });
  const snap = await repo.getSnapshot();

  assert.equal(expandQueryForMatching('খতিয়ান'), expandQueryForMatching('খতিয়ান'));
  assert.equal(detectServiceId('jomir namjari korar niyom ki?', snap), null);
  assert.equal(detectServiceId('খতিয়ান হালনাগাদ করতে চাই', snap), null);
  assert.equal(detectServiceId('আমার জমির কাগজ ঠিক করতে হবে।', snap), null);
});

// 3. Multi-candidate ranking & qualitative match quality
test('S4B-RANK-03: rankServiceCandidates returns structured signals, margin, and match level', () => {
  const snap = makeSeedSnapshot();
  const clear = rankServiceCandidates('পুলিশ ক্লিয়ারেন্স সার্টিফিকেট', snap);
  assert.equal(clear.matchLevel, 'high');
  assert.equal(clear.candidates[0]?.id, 'police-clearance');
  assert.ok(clear.signals.length > 0);

  const ambig = rankServiceCandidates('পাসপোর্ট নাকি পুলিশ ক্লিয়ারেন্স কোনটা আগে?', snap);
  assert.equal(ambig.matchLevel, 'ambiguous');
  assert.equal(ambig.clarificationReason, 'multi_service_comparison');
  assert.ok(ambig.candidates.length >= 2);
  assert.equal(detectServiceId('পাসপোর্ট নাকি পুলিশ ক্লিয়ারেন্স কোনটা আগে?', snap), null);

  const broadLand = rankServiceCandidates('আমার জমির কাগজ ঠিক করতে হবে।', snap);
  assert.equal(broadLand.matchLevel, 'ambiguous');
  assert.equal(broadLand.clarificationReason, 'broad_land_domain');
  assert.equal(broadLand.candidates[0]?.id, 'land-mutation');
});

// 4. Multi-rule follow-up prompts for nid-correction and new-passport
test('S4B-FOLLOW-04: Underspecified nid-correction & new-passport trigger targeted follow-ups', () => {
  const snap = makeSeedSnapshot();

  const nidAsk = evaluateRuleEngine({ query: 'আমার NID সংশোধন করতে চাই', language: 'bn' }, snap);
  assert.equal(nidAsk.response.status, 'needs_followup');
  assert.equal(nidAsk.response.follow_up_questions[0]?.slot, 'correction_scope');

  const nidResolved = evaluateRuleEngine(
    { query: 'আমার NID সংশোধন করতে চাই', language: 'bn', slots: { correction_scope: 'spelling' } },
    snap
  );
  assert.equal(nidResolved.response.status, 'resolved');
  assert.ok(nidResolved.response.evidence_used?.rule_codes.includes('NID-R01'));

  const passAsk = evaluateRuleEngine({ query: 'নতুন ই-পাসপোর্ট করতে চাই', language: 'bn' }, snap);
  assert.equal(passAsk.response.status, 'needs_followup');
  assert.equal(passAsk.response.follow_up_questions[0]?.slot, 'age_group');

  const passForce = evaluateRuleEngine(
    { query: 'নতুন ই-পাসপোর্ট করতে চাই', language: 'bn', slots: { __force_resolve: 'true' } },
    snap
  );
  assert.equal(passForce.response.status, 'resolved');
});

// 5. Freshness bands & source-conflict detection (no fabricated timestamps)
test('S4B-FRESH-05: Freshness & source-conflict checks flag aging, stale, unknown, and conflicting records', () => {
  const baseSvc = structuredClone(GOVERNMENT_SERVICES[0]) as GovernmentService;
  const freshSrc = structuredClone(OFFICIAL_SOURCES[0]) as OfficialSource;
  const ref = new Date('2026-12-28T00:00:00.000Z');

  // Fresh (<=90d)
  const fresh = evaluateFreshnessAndConflicts(
    { ...baseSvc, last_verified: '2026-12-01', verification_status: 'verified' },
    [{ ...freshSrc, last_verified: '2026-12-01', status: 'verified' }],
    ref
  );
  assert.equal(fresh.status, 'fresh');
  assert.equal(fresh.age_days, 27);
  assert.equal(fresh.source_conflicts, false);

  // Aging (91-180d)
  const aging = evaluateFreshnessAndConflicts(
    { ...baseSvc, last_verified: '2026-08-20', verification_status: 'verified' },
    [{ ...freshSrc, last_verified: '2026-08-20', status: 'verified' }],
    ref
  );
  assert.equal(aging.status, 'aging');
  assert.ok(aging.age_days !== null && aging.age_days > 90 && aging.age_days <= 180);

  // Stale (>180d)
  const stale = evaluateFreshnessAndConflicts(
    { ...baseSvc, last_verified: '2025-01-01', verification_status: 'verified' },
    [{ ...freshSrc, last_verified: '2025-01-01', status: 'verified' }],
    ref
  );
  assert.equal(stale.status, 'stale');
  assert.ok(stale.age_days !== null && stale.age_days > 180);

  // Conflict: verified service referencing outdated source
  const conflictOutdated = evaluateFreshnessAndConflicts(
    { ...baseSvc, last_verified: '2026-12-01', verification_status: 'verified' },
    [{ ...freshSrc, last_verified: '2026-12-01', status: 'outdated' }],
    ref
  );
  assert.equal(conflictOutdated.source_conflicts, true);
  assert.ok(conflictOutdated.notes_en.some((n) => n.toLowerCase().includes('outdated')));

  // Conflict: verified service referencing pending source
  const conflictPending = evaluateFreshnessAndConflicts(
    { ...baseSvc, last_verified: '2026-12-01', verification_status: 'verified' },
    [{ ...freshSrc, last_verified: '2026-12-01', status: 'pending' }],
    ref
  );
  assert.equal(conflictPending.source_conflicts, true);

  // Unknown invalid date never fabricates a timestamp
  const unknown = evaluateFreshnessAndConflicts(
    { ...baseSvc, last_verified: 'invalid-date', verification_status: 'pending' },
    [],
    ref
  );
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.last_verified, null);
  assert.equal(unknown.age_days, null);
});

// 6. Guidance intent, missing information, evidence used & bilingual RAG context
test('S4B-CTX-06: Bilingual RAG context, guidance_intent, missing_information, and evidence_used populated accurately', () => {
  const snap = makeSeedSnapshot();
  assert.equal(classifyGuidanceIntent('ট্রেড লাইসেন্সের ফি কত?', 'resolved'), 'fees_time');
  assert.equal(classifyGuidanceIntent('documents needed for trade license', 'resolved'), 'documents');
  assert.equal(classifyGuidanceIntent('eligibility rules for passport', 'resolved'), 'eligibility');
  assert.equal(classifyGuidanceIntent('how to apply for police clearance', 'resolved'), 'procedure');

  const enRes = evaluateRuleEngine(
    {
      query: 'New e-passport documents for adult',
      language: 'en',
      referenceDate: new Date('2026-12-28T00:00:00.000Z'),
    },
    snap
  );
  assert.equal(enRes.response.status, 'resolved');
  assert.equal(enRes.response.guidance_intent, 'documents');
  assert.ok(enRes.response.evidence_used?.rule_codes.includes('DIP-R01'));
  assert.ok(enRes.response.missing_information?.some((m) => m.field === 'fees'));
  assert.ok(enRes.response.missing_information?.some((m) => m.field === 'processing_time'));

  const ctxObj = JSON.parse(enRes.knowledgeContextText) as {
    language: string;
    service: { name: string };
    freshness: { status: string };
    missing_information: Array<{ field: string }>;
  };
  assert.equal(ctxObj.language, 'en');
  assert.equal(ctxObj.service.name, 'New e-Passport Application');
  assert.equal(ctxObj.freshness.status, 'fresh');
  assert.ok(ctxObj.missing_information.length >= 2);
});

// 7. Numeric-claim grounding guard unit tests
test('S4B-GUARD-07: verifyGeneratedNumericClaims blocks fabricated fees/durations when pending/unknown', () => {
  const ctx = JSON.stringify({
    service: { id: 'new-passport', notes: 'Applicants aged 18+ or 17 digit record, helpline 16122' },
    fees: { status: 'pending', summary: 'Pending verification' },
    processing_time: { status: 'pending', summary: 'Pending verification' },
  });

  // Fabricated fees in EN & BN must be blocked
  assert.equal(
    verifyGeneratedNumericClaims(['The passport fee is ৳5,750.'], {
      knowledgeContextText: ctx,
      feesStatus: 'pending',
      processingTimeStatus: 'pending',
    }).ok,
    false
  );
  assert.equal(
    verifyGeneratedNumericClaims(['সরকারি ফি ৫০০ টাকা লাগবে।'], {
      knowledgeContextText: ctx,
      feesStatus: 'pending',
      processingTimeStatus: 'pending',
    }).ok,
    false
  );

  // Fabricated durations in EN & BN must be blocked
  assert.equal(
    verifyGeneratedNumericClaims(['It usually takes 7 working days to deliver.'], {
      knowledgeContextText: ctx,
      feesStatus: 'pending',
      processingTimeStatus: 'pending',
    }).ok,
    false
  );
  assert.equal(
    verifyGeneratedNumericClaims(['সাধারণত ১৫ দিন সময় লাগে।'], {
      knowledgeContextText: ctx,
      feesStatus: 'pending',
      processingTimeStatus: 'pending',
    }).ok,
    false
  );

  // Numbers grounded verbatim in context (18+, 17 digit, helpline 16122) are allowed
  assert.equal(
    verifyGeneratedNumericClaims(['Applicants aged 18+ can call helpline 16122.'], {
      knowledgeContextText: ctx,
      feesStatus: 'pending',
      processingTimeStatus: 'pending',
    }).ok,
    true
  );

  // Verified fees allow numeric mention
  assert.equal(
    verifyGeneratedNumericClaims(['Official fee is BDT 500.'], {
      knowledgeContextText: ctx,
      feesStatus: 'verified',
      processingTimeStatus: 'pending',
    }).ok,
    true
  );
});

// 8. End-to-end /api/assistant integration: skips LLM on needs_clarification, blocks hallucinated fees, fails closed on KB outage
test('S4B-API-08: /api/assistant skips LLM on clarification, rejects hallucinated fee/day claims, and fails closed on 503', async () => {
  const adapter = new MemoryAdapter(cloneRawSeed());
  const repo = new KnowledgeRepository({ adapter, logger: silentLogger });
  let geminiCalls = 0;

  const app = createApiApp({
    repository: repo,
    geminiClientProvider: () =>
      ({
        interactions: {
          create: async () => {
            geminiCalls += 1;
            return {
              output_text: JSON.stringify({
                summary: 'The e-Passport fee is ৳5,750 and takes 15 working days.',
                next_action: 'Visit https://www.epassport.gov.bd/ to apply.',
              }),
            };
          },
        },
      }) as never,
  });

  await withServer(app, async (baseUrl) => {
    // 8a. Ambiguous query skips Gemini completely
    const ambRes = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'আমার জমির কাগজ ঠিক করতে হবে।', language: 'bn' }),
    });
    assert.equal(ambRes.status, 200);
    const ambData = (await ambRes.json()) as {
      response: { status: string; ambiguous_candidates?: Array<{ id: string }> };
    };
    assert.equal(ambData.response.status, 'needs_clarification');
    assert.equal(geminiCalls, 0);
    assert.equal(ambData.response.ambiguous_candidates?.[0]?.id, 'land-mutation');

    // 8b. Fabricated fee & duration from mock Gemini rejected -> safe fallback to rule_engine
    const hallRes = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'new passport application for adult',
        language: 'en',
        slots: { __force_resolve: 'true' },
      }),
    });
    assert.equal(hallRes.status, 200);
    const hallData = (await hallRes.json()) as {
      response: { generated_with: string; summary: string };
      warning?: string;
    };
    assert.equal(geminiCalls, 1);
    assert.equal(hallData.response.generated_with, 'rule_engine');
    assert.equal(hallData.response.summary.includes('5,750'), false);
    assert.ok(hallData.warning?.toLowerCase().includes('unverified'));

    // 8c. KB outage fails closed with HTTP 503 (never invokes Gemini)
    adapter.shouldFail = true;
    const outRes = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'new passport application for adult', language: 'en' }),
    });
    assert.equal(outRes.status, 503);
    assert.equal(geminiCalls, 1);
  });
});

async function main() {
  let passed = 0;
  let failed = 0;
  for (const t of TESTS) {
    try {
      await t.fn();
      passed += 1;
      console.log(`PASS  ${t.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${t.name}`);
      console.error(error);
    }
  }
  console.log(`\nStage 4B AI intelligence tests: ${passed}/${TESTS.length} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
