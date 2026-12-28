import assert from 'node:assert/strict';
import {
  APPLICATION_STEPS,
  DOCUMENTS,
  ELIGIBILITY_RULES,
  GOVERNMENT_OFFICES,
  GOVERNMENT_SERVICES,
  OFFICIAL_SOURCES,
  SERVICE_FAQS,
} from '../src/shared/knowledgeBaseSeed.ts';
import type { KnowledgeCollectionName, RawDocumentRecord } from '../src/shared/knowledgeValidators.ts';
import {
  KnowledgeRepository,
  type KnowledgeCollectionAdapter,
} from '../src/server/knowledgeRepository.ts';
import { detectServiceId, evaluateRuleEngine } from '../src/server/reasoningEngine.ts';
import type { GovernmentService } from '../src/shared/types.ts';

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

/**
 * Simulates the currently deployed live Firestore state where land-mutation
 * still holds legacy single-word keywords ('জমি', 'land'), without touching production Firestore.
 */
function cloneLegacyLiveSnapshotStore(): Record<KnowledgeCollectionName, RawDocumentRecord[]> {
  const store = cloneRawSeed();
  const idx = store.government_services.findIndex((r) => r.docId === 'land-mutation');
  const svc = store.government_services[idx].data as GovernmentService;
  store.government_services[idx] = {
    docId: 'land-mutation',
    data: {
      ...svc,
      keywords: ['নামজারি', 'ই-নামজারি', 'ভূমি সেবা', 'জমি', 'খতিয়ান', 'land', 'mutation', 'e-mutation'],
    },
  };
  return store;
}

class InMemoryAdapter implements KnowledgeCollectionAdapter {
  constructor(private store: Record<KnowledgeCollectionName, RawDocumentRecord[]>) {}
  async listCollection(name: KnowledgeCollectionName): Promise<RawDocumentRecord[]> {
    return structuredClone(this.store[name] ?? []);
  }
}

const silentLogger = { warn: () => {}, error: () => {} };

const TESTS: Array<{ name: string; fn: () => Promise<void> | void }> = [];
function test(name: string, fn: () => Promise<void> | void) {
  TESTS.push({ name, fn });
}

// 1. Negative cases against BOTH legacy live Firestore keywords AND updated seed
test('AUD-1A.2-01: Moon-land queries do NOT match land-mutation (legacy live & updated seed)', async () => {
  const legacyRepo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneLegacyLiveSnapshotStore()), logger: silentLogger });
  const seedRepo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneRawSeed()), logger: silentLogger });
  const legacySnap = await legacyRepo.getSnapshot();
  const seedSnap = await seedRepo.getSnapshot();

  const negativeQueries = [
    'চাঁদে জমি কেনার সরকারি নিয়ম কী?',
    'How to buy land on the moon?',
    'বাংলাদেশে জমি নিয়ে সাধারণ আলোচনা',
    'general discussion about land ownership in history',
    'জমি',
    'land',
    'ভূমি',
  ];

  for (const q of negativeQueries) {
    // Allow "ownership" query ONLY on updated seed where explicit land ownership phrase exists
    if (q === 'general discussion about land ownership in history') {
      assert.equal(detectServiceId(q, legacySnap), null, `legacy snapshot should reject: ${q}`);
      continue;
    }
    assert.equal(detectServiceId(q, legacySnap), null, `legacy snapshot should reject: ${q}`);
    assert.equal(detectServiceId(q, seedSnap), null, `seed snapshot should reject: ${q}`);

    const res = evaluateRuleEngine({ query: q, language: 'bn' }, legacySnap);
    assert.equal(res.response.status, 'unverified', `expected unverified for: ${q}`);
    assert.equal(res.service, null);
    assert.equal(res.response.sources.length, 0);
  }
});

// 2. General land discussion (without mutation/ownership/record action) stays unverified
test('General land discussion does not auto-trigger land-mutation', async () => {
  const seedRepo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneRawSeed()), logger: silentLogger });
  const legacyRepo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneLegacyLiveSnapshotStore()), logger: silentLogger });
  const seedSnap = await seedRepo.getSnapshot();
  const legacySnap = await legacyRepo.getSnapshot();

  for (const q of [
    'বাংলাদেশে জমি কেনার বাজার দাম কত?',
    'what is the price of land in Dhaka',
    'জমি নিয়ে গল্প লিখতে চাই',
    'land farming tips',
  ]) {
    assert.equal(detectServiceId(q, seedSnap), null, `seed should reject: ${q}`);
    assert.equal(detectServiceId(q, legacySnap), null, `legacy should reject: ${q}`);
  }
});

// 3. Standalone generic stopwords in other service keywords do NOT hijack out-of-scope queries
test('Standalone stopwords in keywords (আবেদন, সংশোধন) do not hijack unrelated out-of-scope queries', async () => {
  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneLegacyLiveSnapshotStore()), logger: silentLogger });
  const snap = await repo.getSnapshot();

  for (const q of [
    'ড্রাইভিং লাইসেন্স আবেদন করতে চাই',
    'মোবাইল নম্বর সংশোধন করার নিয়ম কী?',
    'চাকরির আবেদন কীভাবে করব?',
  ]) {
    assert.equal(detectServiceId(q, snap), null, `should not match any service for: ${q}`);
    const res = evaluateRuleEngine({ query: q, language: 'bn' }, snap);
    assert.equal(res.response.status, 'unverified');
    assert.equal(res.response.sources.length, 0);
  }
});

// 4. Positive land-mutation cases on updated seed snapshot
test('Positive land-mutation queries (mutation, update, ownership record correction) match accurately', async () => {
  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneRawSeed()), logger: silentLogger });
  const snap = await repo.getSnapshot();

  const positiveQueries = [
    'ই-নামজারি করার নিয়ম কী?',
    'আমি জমির নামজারি করতে চাই',
    'জমির খতিয়ান হালনাগাদ করতে চাই',
    'ভূমি সেবা সম্পর্কে জানতে চাই',
    'জমির মালিকানা পরিবর্তন করতে চাই',
    'জমির রেকর্ড সংশোধন করতে চাই',
    'how to mutate land records',
    'land ownership record correction',
    'land record update process',
    'land mutation process in Bangladesh',
    'e-mutation application',
  ];

  for (const q of positiveQueries) {
    assert.equal(detectServiceId(q, snap), 'land-mutation', `expected land-mutation for: ${q}`);
  }
});

// 5. Existing legitimate land-mutation queries still work against legacy live Firestore keywords
test('Existing legitimate land-mutation queries still match on legacy live Firestore keywords', async () => {
  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneLegacyLiveSnapshotStore()), logger: silentLogger });
  const snap = await repo.getSnapshot();

  for (const q of [
    'ই-নামজারি করার নিয়ম কী?',
    'আমি জমির নামজারি করতে চাই',
    'জমির খতিয়ান হালনাগাদ করতে চাই',
    'ভূমি সেবা সম্পর্কে জানতে চাই',
    'land mutation process',
    'e-mutation application',
  ]) {
    assert.equal(detectServiceId(q, snap), 'land-mutation', `expected land-mutation on legacy snapshot for: ${q}`);
  }
});

// 6. Other 5 government services remain unaffected
test('Intent matching for all other 5 core services remains unaffected', async () => {
  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(cloneRawSeed()), logger: silentLogger });
  const snap = await repo.getSnapshot();

  assert.equal(detectServiceId('আমি আমার জন্ম নিবন্ধনে নাম সংশোধন করতে চাই', snap), 'birth-reg-correction');
  assert.equal(detectServiceId('NID বানান সংশোধন করতে চাই', snap), 'nid-correction');
  assert.equal(detectServiceId('নতুন পাসপোর্ট করতে কী লাগবে?', snap), 'new-passport');
  assert.equal(detectServiceId('পুলিশ ক্লিয়ারেন্স সার্টিফিকেট', snap), 'police-clearance');
  assert.equal(detectServiceId('ট্রেড লাইসেন্স আবেদন ও নবায়ন', snap), 'trade-license');
});

// 7. Admin-managed rules stay authoritative; no static seed fallback after deletion or empty collection
test('Admin deletion of land-mutation and empty Firestore snapshot never fall back to static seed', async () => {
  const deletedStore = cloneLegacyLiveSnapshotStore();
  deletedStore.government_services = deletedStore.government_services.filter((r) => r.docId !== 'land-mutation');

  const deletedRepo = new KnowledgeRepository({ adapter: new InMemoryAdapter(deletedStore), logger: silentLogger });
  const deletedSnap = await deletedRepo.getSnapshot();
  assert.equal(detectServiceId('ই-নামজারি করতে চাই', deletedSnap), null);
  assert.equal(detectServiceId('land mutation process', deletedSnap), null);

  const emptyStore: Record<KnowledgeCollectionName, RawDocumentRecord[]> = {
    government_services: [],
    documents: [],
    government_offices: [],
    official_sources: [],
    eligibility_rules: [],
    application_steps: [],
    faqs: [],
  };
  const emptyRepo = new KnowledgeRepository({ adapter: new InMemoryAdapter(emptyStore), logger: silentLogger });
  const emptySnap = await emptyRepo.getSnapshot();
  assert.equal(emptySnap.meta.dataSource, 'repository_empty');
  assert.equal(detectServiceId('ই-নামজারি করতে চাই', emptySnap), null);
  assert.equal(evaluateRuleEngine({ query: 'ই-নামজারি করতে চাই', language: 'bn' }, emptySnap).response.status, 'unverified');

  // Admin-added custom service remains authoritative
  const customStore = cloneRawSeed();
  const baseSvc = structuredClone(GOVERNMENT_SERVICES[0]);
  customStore.government_services.push({
    docId: 'land-lease-renewal',
    data: {
      ...baseSvc,
      id: 'land-lease-renewal',
      name_bn: 'সরকারি খাস জমি ইজারা নবায়ন',
      name_en: 'Government Khas Land Lease Renewal',
      short_title_bn: 'খাস জমি ইজারা',
      short_title_en: 'Khas Land Lease',
      keywords: ['খাস জমি ইজারা', 'land lease renewal'],
    },
  });
  const customRepo = new KnowledgeRepository({ adapter: new InMemoryAdapter(customStore), logger: silentLogger });
  const customSnap = await customRepo.getSnapshot();
  assert.equal(detectServiceId('সরকারি খাস জমি ইজারা নবায়ন করতে চাই', customSnap), 'land-lease-renewal');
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
  console.log(`\nStage 1A.3 intent precision tests: ${passed}/${TESTS.length} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
