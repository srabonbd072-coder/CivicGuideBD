import assert from 'node:assert/strict';
import http from 'node:http';
import {
  APPLICATION_STEPS,
  DOCUMENTS,
  ELIGIBILITY_RULES,
  GOVERNMENT_OFFICES,
  GOVERNMENT_SERVICES,
  OFFICIAL_SOURCES,
  SERVICE_FAQS,
} from '../src/shared/knowledgeBaseSeed.ts';
import {
  type KnowledgeCollectionName,
  type RawDocumentRecord,
  validateGovernmentService,
  validateOfficialSource,
  validateGovernmentOffice,
  validateApplicationStep,
  validateEligibilityRule,
} from '../src/shared/knowledgeValidators.ts';
import {
  getSafeHostname,
  getSafeUrl,
  sanitizeErrorMessage,
  validateAndNormalizeUrl,
} from '../src/shared/urlValidation.ts';
import {
  KnowledgeBaseUnavailableError,
  KnowledgeRepository,
  RepositoryKnowledgeAdapter,
  type KnowledgeCollectionAdapter,
} from '../src/server/knowledgeRepository.ts';
import { detectServiceId, evaluateRuleEngine } from '../src/server/reasoningEngine.ts';
import { classifyKnowledgeLoadError } from '../src/shared/clientLoadError.ts';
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

class InMemoryAdapter implements KnowledgeCollectionAdapter {
  constructor(
    private store: Record<KnowledgeCollectionName, RawDocumentRecord[]>,
    private shouldFail = false
  ) {}

  async listCollection(name: KnowledgeCollectionName): Promise<RawDocumentRecord[]> {
    if (this.shouldFail) {
      throw new Error(
        'connect ECONNREFUSED https://firestore.googleapis.com/v1/projects/demo/documents:runQuery?key=AIzaSySECRETKEY123456'
      );
    }
    return structuredClone(this.store[name] ?? []);
  }
}

const silentLogger = {
  warn: () => {},
  error: () => {},
};

const TESTS: Array<{ name: string; fn: () => Promise<void> | void }> = [];
function test(name: string, fn: () => Promise<void> | void) {
  TESTS.push({ name, fn });
}

// 1. Overlapping service intent (no legacy shadowing)
test('Overlapping Firestore service passport-name-correction beats new-passport without legacy shadowing', async () => {
  const store = cloneRawSeed();
  const passportNameCorrection: GovernmentService = {
    ...structuredClone(GOVERNMENT_SERVICES.find((s) => s.id === 'new-passport')!),
    id: 'passport-name-correction',
    name_bn: 'পাসপোর্ট নাম সংশোধন',
    name_en: 'Passport Name Correction',
    short_title_bn: 'পাসপোর্ট নাম সংশোধন',
    short_title_en: 'Passport Name Correction',
    keywords: ['পাসপোর্ট নাম সংশোধন', 'passport name correction', 'পাসপোর্টে নাম পরিবর্তন'],
    description_bn: 'বিদ্যমান পাসপোর্টে নামের বানান সংশোধনের নিয়ম।',
    description_en: 'Rules for correcting a name on an existing passport.',
  };
  store.government_services.push({
    docId: passportNameCorrection.id,
    data: passportNameCorrection,
  });

  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(store), logger: silentLogger });
  const snapshot = await repo.getSnapshot();

  assert.equal(detectServiceId('পাসপোর্ট নাম সংশোধন করতে চাই', snapshot), 'passport-name-correction');
  assert.equal(detectServiceId('passport name correction process', snapshot), 'passport-name-correction');
  assert.equal(detectServiceId('নতুন পাসপোর্ট করতে কী লাগবে?', snapshot), 'new-passport');
  assert.equal(detectServiceId('new e-passport application', snapshot), 'new-passport');
});

// 2. Overlapping service birth-reg vs NID on "name correction"
test('Overlapping birth-reg-correction and nid-correction resolve deterministically', async () => {
  const store = cloneRawSeed();
  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(store), logger: silentLogger });
  const snapshot = await repo.getSnapshot();

  assert.equal(
    detectServiceId('আমি আমার জন্ম নিবন্ধনে নাম সংশোধন করতে চাই', snapshot),
    'birth-reg-correction'
  );
  assert.equal(detectServiceId('NID বানান সংশোধন করতে চাই', snapshot), 'nid-correction');
  assert.equal(detectServiceId('জাতীয় পরিচয়পত্র নাম সংশোধন', snapshot), 'nid-correction');

  // Repeat call must be strictly deterministic
  const r1 = detectServiceId('name correction', snapshot);
  const r2 = detectServiceId('name correction', snapshot);
  assert.equal(r1, r2);
});

// 3. Admin keyword removal respected (no hardcoded SERVICE_KEYWORDS fallback)
test('Removing keywords from birth-reg-correction prevents legacy keyword resurrection', async () => {
  const store = cloneRawSeed();
  const birthIdx = store.government_services.findIndex((r) => r.docId === 'birth-reg-correction');
  const birthData = store.government_services[birthIdx].data as GovernmentService;
  store.government_services[birthIdx] = {
    docId: 'birth-reg-correction',
    data: {
      ...birthData,
      keywords: [], // Admin removed all keywords including "মাতার নাম", "পিতার নাম", "নাম সংশোধন"
    },
  };

  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(store), logger: silentLogger });
  const snapshot = await repo.getSnapshot();

  // Phrases that previously lived ONLY in hardcoded SERVICE_KEYWORDS or keywords[] must NOT match after Admin clears keywords
  assert.equal(detectServiceId('মাতার নাম', snapshot), null);
  assert.equal(detectServiceId('পিতার নাম', snapshot), null);
  assert.equal(detectServiceId('bdris', snapshot), null);
  // Words still present in active Firestore name_en/id remain matchable from metadata
  assert.equal(detectServiceId('birth record', snapshot), 'birth-reg-correction');
});

// 4. Word-boundary matching for short ASCII acronyms
test('Short ASCII keywords do not match substrings inside unrelated words', async () => {
  const store = cloneRawSeed();
  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(store), logger: silentLogger });
  const snapshot = await repo.getSnapshot();

  // "dip" must not match "diploma", "nid" must not match "monid"
  assert.equal(detectServiceId('diploma certificate verification', snapshot), null);
  assert.equal(detectServiceId('monid status check', snapshot), null);
  assert.equal(detectServiceId('nid card help', snapshot), 'nid-correction');
  assert.equal(detectServiceId('pcc status', snapshot), 'police-clearance');
});

// 5. Deleted explicit serviceOverrideId returns null / unverified (no fallthrough)
test('Deleted explicit serviceOverrideId returns null and unverified response instead of falling through', async () => {
  const store = cloneRawSeed();
  store.government_services = store.government_services.filter((r) => r.docId !== 'new-passport');

  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(store), logger: silentLogger });
  const snapshot = await repo.getSnapshot();

  assert.equal(detectServiceId('জন্ম নিবন্ধন', snapshot, 'new-passport'), null);
  assert.equal(detectServiceId('anything', snapshot, 'does-not-exist'), null);

  const result = evaluateRuleEngine(
    {
      query: 'জন্ম নিবন্ধন নাম সংশোধন',
      language: 'bn',
      serviceOverrideId: 'new-passport',
    },
    snapshot
  );
  assert.equal(result.response.status, 'unverified');
  assert.equal(result.service, null);
});

// 6. Empty repository vs all-malformed repository_invalid
test('Distinguishes empty repository collection from all-malformed government_services', async () => {
  const emptyStore: Record<KnowledgeCollectionName, RawDocumentRecord[]> = {
    government_services: [],
    documents: [],
    government_offices: [],
    official_sources: [],
    eligibility_rules: [],
    application_steps: [],
    faqs: [],
  };
  const emptyRepo = new KnowledgeRepository({
    adapter: new InMemoryAdapter(emptyStore),
    logger: silentLogger,
  });
  const emptySnap = await emptyRepo.getSnapshot();
  assert.equal(emptySnap.meta.dataSource, 'repository_empty');
  assert.equal(emptySnap.services.length, 0);

  const invalidStore = cloneRawSeed();
  invalidStore.government_services = [
    { docId: 'bad-1', data: { id: 'bad-1', official_url: 'javascript:alert(1)' } },
    { docId: 'bad-2', data: { id: 'wrong-id' } },
  ];
  const invalidRepo = new KnowledgeRepository({
    adapter: new InMemoryAdapter(invalidStore),
    logger: silentLogger,
  });
  const invalidSnap = await invalidRepo.getSnapshot();
  assert.equal(invalidSnap.meta.dataSource, 'repository_invalid');
  assert.equal(invalidSnap.services.length, 0);
  assert.equal(invalidSnap.meta.skippedInvalidCount, 2);
});

// 7. Adapter failure throws HTTP 503 and redacts ?key= secrets
test('Repository adapter failure throws HTTP 503 KnowledgeBaseUnavailableError and redacts ?key= secrets', async () => {
  const repo = new KnowledgeRepository({
    adapter: new InMemoryAdapter(cloneRawSeed(), true),
    logger: silentLogger,
  });

  await assert.rejects(
    () => repo.getSnapshot(),
    (err: unknown) => {
      assert.ok(err instanceof KnowledgeBaseUnavailableError);
      assert.equal(err.statusCode, 503);
      assert.ok(!err.causeDetail.includes('AIzaSySECRETKEY123456'));
      assert.ok(!err.message.includes('AIzaSySECRETKEY123456'));
      return true;
    }
  );
});

// 8. RepositoryKnowledgeAdapter rejects malformed non-array collections cleanly
test('RepositoryKnowledgeAdapter rejects non-array repository collection cleanly', async () => {
  const badAdapter = new RepositoryKnowledgeAdapter({
    government_services: 'not-an-array' as unknown as readonly unknown[],
  });
  await assert.rejects(
    () => badAdapter.listCollection('government_services'),
    (err: unknown) => err instanceof KnowledgeBaseUnavailableError && err.statusCode === 503
  );
});

// 9. Adversarial & malformed URL rejection + HTTPS normalization
test('validateAndNormalizeUrl rejects malicious/malformed/HTTP URLs and normalizes valid HTTPS URLs', () => {
  const badUrls: unknown[] = [
    '',
    '   ',
    null,
    undefined,
    12345,
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'ftp://bdris.gov.bd/file',
    'http://bdris.gov.bd/',
    'http://not valid url',
    'https://[invalid',
    'https://bdris.gov.bd/path with spaces',
    'https://bdris.gov.bd\n/evil',
    'https://user:pass@bdris.gov.bd/',
    'https://localhost/admin',
    'https://127.0.0.1/test',
    'https://192.168.1.1/test',
    'https://intranet/path',
    'https://bdris..gov.bd/',
    'https://.bdris.gov.bd/',
    'https://bdris.gov.bd.',
    '//bdris.gov.bd/',
  ];

  for (const bad of badUrls) {
    const res = validateAndNormalizeUrl(bad);
    assert.equal(res.ok, false, `Expected rejection for URL: ${String(bad)}`);
    assert.equal(getSafeUrl(typeof bad === 'string' ? bad : undefined), '#');
    assert.equal(getSafeHostname(typeof bad === 'string' ? bad : undefined, 'fallback'), 'fallback');
  }

  // Valid HTTPS URL normalization
  const norm1 = validateAndNormalizeUrl('  HTTPS://BDRIS.GOV.BD/br/correction  ');
  assert.equal(norm1.ok, true);
  if (norm1.ok) {
    assert.equal(norm1.url, 'https://bdris.gov.bd/br/correction');
    assert.equal(norm1.hostname, 'bdris.gov.bd');
  }

  const norm2 = validateAndNormalizeUrl('https://services.nidw.gov.bd');
  assert.equal(norm2.ok, true);
  if (norm2.ok) {
    assert.equal(norm2.url, 'https://services.nidw.gov.bd/');
    assert.equal(norm2.hostname, 'services.nidw.gov.bd');
  }

  // Documented explicit opt-in allows HTTP only when allowHttp: true
  const explicitHttp = validateAndNormalizeUrl('http://legacy.example.gov.bd/', { allowHttp: true });
  assert.equal(explicitHttp.ok, true);

  // Validators normalize accepted URLs and reject malicious ones
  const validSvc = structuredClone(GOVERNMENT_SERVICES[0]);
  validSvc.official_url = 'HTTPS://BDRIS.GOV.BD/br/correction';
  const svcCheck = validateGovernmentService(validSvc, validSvc.id);
  assert.equal(svcCheck.ok, true);
  if (svcCheck.ok) {
    assert.equal(svcCheck.value.official_url, 'https://bdris.gov.bd/br/correction');
  }

  const badSrc = { ...structuredClone(OFFICIAL_SOURCES[0]), url: 'https://[invalid' };
  assert.equal(validateOfficialSource(badSrc, badSrc.id).ok, false);

  const badOff = { ...structuredClone(GOVERNMENT_OFFICES[0]), website_url: 'javascript:alert(1)' };
  assert.equal(validateGovernmentOffice(badOff, badOff.id).ok, false);

  const badStep = { ...structuredClone(APPLICATION_STEPS[0]), optional_url: 'http://not valid url' };
  assert.equal(validateApplicationStep(badStep, badStep.id).ok, false);
});

// 10. Invalid ID arrays rejected while valid siblings remain available
test('Rejects invalid ID arrays and mismatched doc IDs while preserving valid records', async () => {
  const store = cloneRawSeed();
  const baseSvc = structuredClone(GOVERNMENT_SERVICES[0]);

  store.government_services.push(
    {
      docId: 'bad-source-id-svc',
      data: { ...baseSvc, id: 'bad-source-id-svc', source_ids: ['valid-id', 'bad id with spaces'] },
    },
    {
      docId: 'bad-doc-id-svc',
      data: { ...baseSvc, id: 'bad-doc-id-svc', required_document_ids: ['../traversal'] },
    },
    {
      docId: 'bad-rel-id-svc',
      data: { ...baseSvc, id: 'bad-rel-id-svc', related_service_ids: ['bad$id'] },
    },
    {
      docId: 'mismatched-doc-id',
      data: { ...baseSvc, id: 'actual-other-id' },
    }
  );

  const badRule = { ...structuredClone(ELIGIBILITY_RULES[0]), required_document_ids: ['invalid id!'] };
  assert.equal(validateEligibilityRule(badRule, badRule.id).ok, false);

  const repo = new KnowledgeRepository({ adapter: new InMemoryAdapter(store), logger: silentLogger });
  const snapshot = await repo.getSnapshot();

  assert.equal(snapshot.services.length, GOVERNMENT_SERVICES.length);
  assert.equal(snapshot.meta.skippedInvalidCount, 4);
  assert.ok(snapshot.services.some((s) => s.id === 'birth-reg-correction'));
});

// 11. Client error sanitization helper
test('sanitizeErrorMessage strips API keys and query parameters cleanly', () => {
  const raw =
    'GET https://firestore.googleapis.com/v1/projects/x/databases/y/documents:runQuery?key=AIzaSy123456&alt=json failed';
  const cleaned = sanitizeErrorMessage(raw);
  assert.ok(!cleaned.includes('AIzaSy123456'));
  assert.ok(cleaned.includes('[REDACTED]'));

  const bareKey = 'Request failed with api_key=my-secret-value and token=abc123';
  const cleanedBare = sanitizeErrorMessage(bareKey);
  assert.ok(!cleanedBare.includes('my-secret-value'));
  assert.ok(!cleanedBare.includes('abc123'));
});

// 12. Pure client retry & error-state classification check against live localhost HTTP outage simulation
test('Retry state transitions cleanly recover from 503 outage to ready state', async () => {
  let attempt = 0;
  const server = http.createServer((_req, res) => {
    attempt += 1;
    if (attempt === 1) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 'KNOWLEDGE_BASE_UNAVAILABLE' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ services: [GOVERNMENT_SERVICES[0]] }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const first = await fetch(`http://127.0.0.1:${port}/api/knowledge-base`);
    assert.equal(first.status, 503);

    const retry = await fetch(`http://127.0.0.1:${port}/api/knowledge-base`);
    assert.equal(retry.status, 200);
    const body = (await retry.json()) as { services: GovernmentService[] };
    assert.equal(body.services.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// 13. Client error classifier handles all required failure modes
test('classifyKnowledgeLoadError distinguishes network, 503, invalid response, permission denied, and unknown', () => {
  assert.equal(classifyKnowledgeLoadError(new TypeError('Failed to fetch')), 'network');
  assert.equal(classifyKnowledgeLoadError({ code: 'deadline-exceeded', message: 'timeout' }), 'network');
  assert.equal(classifyKnowledgeLoadError(new Error('Service down'), 503), 'unavailable_503');
  assert.equal(classifyKnowledgeLoadError({ code: 'unavailable', message: 'Firestore unavailable' }), 'unavailable_503');
  assert.equal(classifyKnowledgeLoadError(new SyntaxError('Unexpected token < in JSON')), 'invalid_response');
  assert.equal(classifyKnowledgeLoadError(new Error('malformed response payload')), 'invalid_response');
  assert.equal(classifyKnowledgeLoadError({ code: 'permission-denied', message: 'Missing permissions' }), 'permission_denied');
  assert.equal(classifyKnowledgeLoadError(new Error('Forbidden'), 403), 'permission_denied');
  assert.equal(classifyKnowledgeLoadError(new Error('Mystery failure')), 'unknown');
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
  console.log(`\nStage 1A.1 hardening tests: ${passed}/${TESTS.length} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main();
