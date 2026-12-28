import assert from 'node:assert/strict';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../server.ts';
import {
  createDefaultKnowledgeRepository,
  KnowledgeBaseUnavailableError,
  KnowledgeRepository,
  RepositoryKnowledgeAdapter,
  type KnowledgeCollectionAdapter,
} from '../src/server/knowledgeRepository.ts';
import { evaluateRuleEngine } from '../src/server/reasoningEngine.ts';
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
  KnowledgeCollectionName,
  RawDocumentRecord,
} from '../src/shared/knowledgeValidators.ts';
import type { GovernmentService } from '../src/shared/types.ts';

class InMemoryFirestoreAdapter implements KnowledgeCollectionAdapter {
  public store: Record<KnowledgeCollectionName, Map<string, unknown>> = {
    government_services: new Map(),
    documents: new Map(),
    government_offices: new Map(),
    official_sources: new Map(),
    eligibility_rules: new Map(),
    application_steps: new Map(),
    faqs: new Map(),
  };
  public shouldFail = false;
  public failMessage = 'Simulated Firestore connection timeout';

  public seedFromBundle() {
    for (const d of GOVERNMENT_SERVICES) this.store.government_services.set(d.id, structuredClone(d));
    for (const d of DOCUMENTS) this.store.documents.set(d.id, structuredClone(d));
    for (const d of GOVERNMENT_OFFICES) this.store.government_offices.set(d.id, structuredClone(d));
    for (const d of OFFICIAL_SOURCES) this.store.official_sources.set(d.id, structuredClone(d));
    for (const d of ELIGIBILITY_RULES) this.store.eligibility_rules.set(d.id, structuredClone(d));
    for (const d of APPLICATION_STEPS) this.store.application_steps.set(d.id, structuredClone(d));
    for (const d of SERVICE_FAQS) this.store.faqs.set(d.id, structuredClone(d));
  }

  public clearAll() {
    for (const key of Object.keys(this.store) as KnowledgeCollectionName[]) {
      this.store[key].clear();
    }
  }

  async listCollection(collectionName: KnowledgeCollectionName): Promise<RawDocumentRecord[]> {
    if (this.shouldFail) {
      throw new Error(this.failMessage);
    }
    return Array.from(this.store[collectionName].entries()).map(([docId, data]) => ({
      docId,
      data: structuredClone(data),
    }));
  }
}

async function withServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>
) {
  const server: http.Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

interface TestResult {
  name: string;
  status: 'PASS' | 'FAIL';
  detail?: string;
}

const results: TestResult[] = [];
async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, status: 'PASS' });
    console.log(`PASS: ${name}`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, status: 'FAIL', detail });
    console.error(`FAIL: ${name}\n  -> ${detail}`);
  }
}

const quietLogger = {
  warn: () => {},
  error: () => {},
};

const NEW_SERVICE: GovernmentService = {
  id: 'driving-license-renewal',
  name_bn: 'ড্রাইভিং লাইসেন্স নবায়ন',
  name_en: 'Driving License Renewal',
  short_title_bn: 'ড্রাইভিং লাইসেন্স',
  short_title_en: 'Driving License',
  category: 'identity',
  description_bn: 'বিআরটিএ এর মাধ্যমে মেয়াদোত্তীর্ণ ড্রাইভিং লাইসেন্স নবায়ন প্রক্রিয়া।',
  description_en: 'Procedure to renew an expired driving license via BRTA.',
  keywords: ['ড্রাইভিং লাইসেন্স', 'driving license', 'brta', 'নবায়ন'],
  application_method: 'hybrid',
  office_id: 'office-nidw',
  official_url: 'https://bsp.brta.gov.bd/',
  source_ids: ['src-bd-portal'],
  required_document_ids: ['doc-nid-copy'],
  eligibility_summary_bn: ['মেয়াদোত্তীর্ণ বা আসন্ন মেয়াদোত্তীর্ণ লাইসেন্সধারী নাগরিক।'],
  eligibility_summary_en: ['Citizen holding an expired or soon-to-expire driving license.'],
  fees: {
    status: 'pending',
    summary_bn: 'সরকারি ফি যাচাই সাপেক্ষ (BRTA পোর্টাল দেখুন)।',
    summary_en: 'Official fee subject to verification (check BRTA portal).',
  },
  processing_time: {
    status: 'pending',
    summary_bn: 'প্রক্রিয়াকরণ সময় যাচাই সাপেক্ষ।',
    summary_en: 'Processing time subject to verification.',
  },
  last_verified: '2026-12-22',
  verification_status: 'pending',
  verification_note_bn: 'টেস্ট ডেটা — যাচাই সাপেক্ষ।',
  verification_note_en: 'Test record — subject to verification.',
  related_service_ids: ['nid-correction'],
  popular: false,
  updated_at: '2026-12-22',
};

async function main() {
  const adapter = new InMemoryFirestoreAdapter();
  adapter.seedFromBundle();

  const capturedGeminiPrompts: string[] = [];
  const fakeGeminiProvider = () =>
    ({
      interactions: {
        create: async ({ input }: { input: string }) => {
          capturedGeminiPrompts.push(input);
          return {
            output_text: JSON.stringify({
              summary: 'Synthesized from live authoritative snapshot.',
              next_action: 'Check the official URL from the snapshot.',
            }),
          };
        },
      },
    }) as unknown as ReturnType<typeof import('../src/server/geminiClient.ts').getGeminiClient>;

  const prodRepo = new KnowledgeRepository({
    adapter,
    logger: quietLogger,
  });

  const app = createApiApp({ repository: prodRepo, geminiClientProvider: fakeGeminiProvider });

  await withServer(app, async (baseUrl) => {
    // Scenario 1: Admin creates a new service in Firestore
    await runTest('1. Create new service in Firestore store', async () => {
      adapter.store.government_services.set(NEW_SERVICE.id, structuredClone(NEW_SERVICE));
      assert.equal(adapter.store.government_services.has('driving-license-renewal'), true);
    });

    // Scenario 2: Backend retrieves the new service
    await runTest('2. Backend /api/knowledge-base retrieves newly created service', async () => {
      const res = await fetch(`${baseUrl}/api/knowledge-base`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.meta.dataSource, 'repository');
      const found = data.services.find((s: GovernmentService) => s.id === NEW_SERVICE.id);
      assert.ok(found, 'Newly created service must appear in /api/knowledge-base');
      assert.equal(found.name_en, 'Driving License Renewal');
      assert.equal(found.verification_status, 'pending');
      assert.deepEqual(found.source_ids, ['src-bd-portal']);
    });

    // Scenario 3: Reasoning engine identifies the new service dynamically
    await runTest('3. Reasoning engine /api/reason dynamically identifies new service (BN & EN)', async () => {
      const bnRes = await fetch(`${baseUrl}/api/reason`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'ড্রাইভিং লাইসেন্স নবায়ন করতে চাই', language: 'bn' }),
      });
      assert.equal(bnRes.status, 200);
      const bnData = await bnRes.json();
      assert.equal(bnData.response.status, 'resolved');
      assert.equal(bnData.response.detected_service_id, 'driving-license-renewal');
      assert.equal(bnData.response.last_verified, '2026-12-22');
      assert.equal(bnData.response.sources.length, 1);

      const enRes = await fetch(`${baseUrl}/api/reason`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'How to renew my driving license via BRTA?', language: 'en' }),
      });
      assert.equal(enRes.status, 200);
      const enData = await enRes.json();
      assert.equal(enData.response.status, 'resolved');
      assert.equal(enData.response.detected_service_id, 'driving-license-renewal');
    });

    // Assistant pre-update capture
    await runTest('3b. AI Assistant receives authoritative newly created service context', async () => {
      capturedGeminiPrompts.length = 0;
      const res = await fetch(`${baseUrl}/api/assistant`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'ড্রাইভিং লাইসেন্স নবায়ন ফি কত?', language: 'bn' }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.response.generated_with, 'gemini_rag');
      assert.equal(data.response.detected_service_id, 'driving-license-renewal');
      assert.equal(capturedGeminiPrompts.length, 1);
      assert.ok(capturedGeminiPrompts[0].includes('https://bsp.brta.gov.bd/'));
      assert.ok(capturedGeminiPrompts[0].includes('2026-12-22'));
    });

    // Scenario 4: Update existing service in Firestore
    await runTest('4. Update existing service in Firestore store', async () => {
      const updated: GovernmentService = {
        ...NEW_SERVICE,
        description_en: 'UPDATED: Online renewal procedure via BRTA Service Portal v2.',
        official_url: 'https://bsp-updated.brta.gov.bd/',
        last_verified: '2026-12-23',
        verification_status: 'verified',
        fees: {
          status: 'verified',
          summary_bn: 'আপডেটেড ফি তথ্য (যাচাইকৃত)।',
          summary_en: 'UPDATED verified fee summary.',
        },
        updated_at: '2026-12-23',
      };
      adapter.store.government_services.set(NEW_SERVICE.id, updated);
      const snap = await prodRepo.getSnapshot();
      const found = snap.services.find((s) => s.id === NEW_SERVICE.id);
      assert.equal(found?.official_url, 'https://bsp-updated.brta.gov.bd/');
      assert.equal(found?.verification_status, 'verified');
    });

    // Scenario 5: Reasoning engine & AI assistant use updated info (zero stale data)
    await runTest('5. Reasoning engine & AI Assistant use updated service info immediately', async () => {
      const rRes = await fetch(`${baseUrl}/api/reason`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'driving license renewal', language: 'en' }),
      });
      assert.equal(rRes.status, 200);
      const rData = await rRes.json();
      assert.equal(rData.response.verification_status, 'verified');
      assert.equal(rData.response.last_verified, '2026-12-23');
      assert.equal(rData.response.fees_and_time.fees_text, 'UPDATED verified fee summary.');
      assert.equal(rData.response.official_links[0].url, 'https://bsp-updated.brta.gov.bd/');

      capturedGeminiPrompts.length = 0;
      const aRes = await fetch(`${baseUrl}/api/assistant`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'driving license renewal fee', language: 'en' }),
      });
      assert.equal(aRes.status, 200);
      assert.equal(capturedGeminiPrompts.length, 1);
      assert.ok(capturedGeminiPrompts[0].includes('https://bsp-updated.brta.gov.bd/'));
      assert.ok(capturedGeminiPrompts[0].includes('UPDATED verified fee summary.'));
      assert.ok(!capturedGeminiPrompts[0].includes('https://bsp.brta.gov.bd/'));
    });

    // Scenario 6: Delete service (both newly created and a legacy seeded service!)
    await runTest('6. Delete service from Firestore store', async () => {
      adapter.store.government_services.delete('driving-license-renewal');
      adapter.store.government_services.delete('police-clearance');
      assert.equal(adapter.store.government_services.has('driving-license-renewal'), false);
      assert.equal(adapter.store.government_services.has('police-clearance'), false);
    });

    // Scenario 7: Deleted service no longer returned as active, related, or matched by reasoning/assistant
    await runTest('7. Deleted service excluded from /api/knowledge-base, /api/reason (incl. override & related), and /api/assistant', async () => {
      const kbRes = await fetch(`${baseUrl}/api/knowledge-base`);
      const kbData = await kbRes.json();
      assert.equal(
        kbData.services.some((s: GovernmentService) => s.id === 'police-clearance'),
        false
      );
      assert.equal(
        kbData.services.some((s: GovernmentService) => s.id === 'driving-license-renewal'),
        false
      );

      // Even legacy keyword phrase "police clearance" MUST return unverified when deleted!
      const pccRes = await fetch(`${baseUrl}/api/reason`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'পুলিশ ক্লিয়ারেন্স সার্টিফিকেট কিভাবে পাব?',
          serviceId: 'police-clearance',
          language: 'bn',
        }),
      });
      const pccData = await pccRes.json();
      assert.equal(pccData.response.status, 'unverified');
      assert.equal(pccData.response.detected_service_id, null);

      // Check related_services of new-passport (which references police-clearance) excludes deleted service!
      const passRes = await fetch(`${baseUrl}/api/reason`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'new passport application', language: 'en' }),
      });
      const passData = await passRes.json();
      assert.equal(
        passData.response.related_services.some((s: { id: string }) => s.id === 'police-clearance'),
        false
      );

      // AI Assistant MUST NOT call Gemini for deleted service
      capturedGeminiPrompts.length = 0;
      const aiRes = await fetch(`${baseUrl}/api/assistant`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'police clearance certificate', language: 'en' }),
      });
      const aiData = await aiRes.json();
      assert.equal(aiData.response.status, 'unverified');
      assert.equal(capturedGeminiPrompts.length, 0, 'Gemini must NOT be invoked for deleted service');
    });

    // Scenario 8: Firestore returns empty collection (NO silent seed fallback!)
    await runTest('8. Empty Firestore collection returns empty arrays & unverified (never stale seed)', async () => {
      adapter.clearAll();
      const kbRes = await fetch(`${baseUrl}/api/knowledge-base`);
      assert.equal(kbRes.status, 200);
      const kbData = await kbRes.json();
      assert.equal(kbData.meta.dataSource, 'repository_empty');
      assert.equal(kbData.services.length, 0);
      assert.equal(kbData.rules.length, 0);

      const rRes = await fetch(`${baseUrl}/api/reason`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'NID correction', language: 'en' }),
      });
      assert.equal(rRes.status, 200);
      const rData = await rRes.json();
      assert.equal(rData.response.status, 'unverified');
      assert.equal(rData.response.related_services.length, 0);
    });

    // Scenario 9: Adapter failure returns HTTP 503 cleanly (zero silent fallback)
    await runTest('9. Adapter failure returns HTTP 503 without silent fallback', async () => {
      adapter.shouldFail = true;

      await assert.rejects(
        () => prodRepo.getSnapshot(),
        (err) => err instanceof KnowledgeBaseUnavailableError && err.statusCode === 503
      );

      for (const [path, method, body] of [
        ['/api/knowledge-base', 'GET', undefined],
        ['/api/reason', 'POST', JSON.stringify({ query: 'NID correction', language: 'en' })],
        ['/api/assistant', 'POST', JSON.stringify({ query: 'NID correction', language: 'en' })],
      ] as const) {
        const res = await fetch(`${baseUrl}${path}`, {
          method,
          headers: body ? { 'content-type': 'application/json' } : undefined,
          body,
        });
        assert.equal(res.status, 503, `${path} must return 503 when repository fails`);
        const json = await res.json();
        assert.equal(json.code, 'KNOWLEDGE_BASE_UNAVAILABLE');
      }

      adapter.shouldFail = false;
    });

    // Scenario 10: Malformed/incomplete Firestore documents are safely skipped without crashing valid docs
    await runTest('10. Malformed/incomplete Firestore docs safely skipped while valid docs work', async () => {
      adapter.seedFromBundle();
      adapter.store.government_services.set('broken-missing-fields', {
        id: 'broken-missing-fields',
        name_en: 'Broken',
      });
      adapter.store.government_services.set('mismatched-doc-id', {
        ...NEW_SERVICE,
        id: 'wrong-inner-id',
      });
      adapter.store.government_services.set('bad-url-service', {
        ...NEW_SERVICE,
        id: 'bad-url-service',
        official_url: 'javascript:alert(1)',
      });
      adapter.store.official_sources.set('bad-source', {
        id: 'bad-source',
        url: 'not-a-url',
      });

      const snap = await prodRepo.getSnapshot();
      assert.equal(snap.meta.dataSource, 'repository');
      assert.equal(snap.services.length, GOVERNMENT_SERVICES.length);
      assert.equal(snap.meta.skippedInvalidCount, 4);
      assert.equal(
        snap.services.some((s) => s.id === 'broken-missing-fields'),
        false
      );
      assert.equal(
        snap.services.some((s) => s.id === 'bad-url-service'),
        false
      );

      // Valid services still reason cleanly
      const evalRes = evaluateRuleEngine(
        {
          query: 'NID বানান সংশোধন',
          language: 'bn',
          slots: { correction_scope: 'spelling' },
        },
        snap
      );
      assert.equal(evalRes.response.status, 'resolved');
      assert.equal(evalRes.response.detected_service_id, 'nid-correction');
    });

    // RepositoryKnowledgeAdapter isolation check
    await runTest('11. RepositoryKnowledgeAdapter deep-clones records per read', async () => {
      const repoAdapter = new RepositoryKnowledgeAdapter();
      const first = await repoAdapter.listCollection('government_services');
      (first[0].data as { name_en: string }).name_en = 'MUTATED';
      const second = await repoAdapter.listCollection('government_services');
      assert.notEqual((second[0].data as { name_en: string }).name_en, 'MUTATED');
    });
  });

  // Authoritative default repository-managed KB validation check
  await runTest('12. Default repository-managed KB loads cleanly with zero invalid records', async () => {
    const repo = createDefaultKnowledgeRepository();
    const snap = await repo.getSnapshot();
    assert.equal(snap.meta.dataSource, 'repository');
    assert.ok(snap.services.length > 0, 'Expected repository KB to have verified services');
    assert.equal(
      snap.meta.skippedInvalidCount,
      0,
      `Unexpected invalid repository records: ${JSON.stringify(snap.meta.invalidDocuments)}`
    );
    console.log(
      `   Repository KB counts: ${JSON.stringify(snap.meta.collectionCounts)} (skipped=${snap.meta.skippedInvalidCount})`
    );
  });

  const failed = results.filter((r) => r.status === 'FAIL');
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} tests passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
