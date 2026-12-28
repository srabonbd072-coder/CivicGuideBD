import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../server.ts';
import {
  KnowledgeRepository,
  type KnowledgeCollectionAdapter,
} from '../src/server/knowledgeRepository.ts';
import {
  hashClientKey,
  InMemoryRateLimitStore,
} from '../src/server/rateLimiter.ts';
import {
  deleteConversationSessionData,
  toPersistedIsoTimestamp,
  type ChatSessionDeletionStore,
} from '../src/shared/chatPersistence.ts';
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
  KNOWLEDGE_COLLECTION_ALLOWED_KEYS,
  validateStrictWriteKeys,
  type KnowledgeCollectionName,
  type RawDocumentRecord,
} from '../src/shared/knowledgeValidators.ts';
import {
  buildPrivacyNotice,
  detectAndRedactPii,
  MAX_PII_INPUT_LENGTH,
  protectUserTextSafe,
} from '../src/shared/piiGuard.ts';
import {
  getQuarantineReason,
  isQuarantinedHost,
  validateOfficialGovernmentUrl,
  verifyGeneratedTextUrls,
} from '../src/shared/urlAllowlist.ts';
import { sanitizeErrorMessage } from '../src/shared/urlValidation.ts';

function cloneSeed(): Record<KnowledgeCollectionName, RawDocumentRecord[]> {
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
  constructor(
    private store: Record<KnowledgeCollectionName, RawDocumentRecord[]>,
    public shouldFail = false
  ) {}

  async listCollection(name: KnowledgeCollectionName): Promise<RawDocumentRecord[]> {
    if (this.shouldFail) {
      throw new Error(
        'Firestore down https://firestore.googleapis.com/v1/x?key=AIzaSyTESTSECRET999'
      );
    }
    return structuredClone(this.store[name] ?? []);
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

const silentLogger = { warn: () => {}, error: () => {} };

const TESTS: Array<{ name: string; fn: () => Promise<void> | void }> = [];
function test(name: string, fn: () => Promise<void> | void) {
  TESTS.push({ name, fn });
}

// ---------- AC-PII: Layered PII Protection ----------

test('AC-PII-01: masks NID/BRN (10/13/17 digits, ASCII & Bangla, spaced), phones, passports, emails, OTP, TIN, address, name', () => {
  const cases: Array<{ input: string; mustNotContain: string[]; category: string }> = [
    { input: 'আমার NID 1234567890 সংশোধন করতে চাই', mustNotContain: ['1234567890'], category: 'nid_or_brn' },
    { input: 'Smart NID 1234 5678 90123 lost', mustNotContain: ['1234 5678 90123'], category: 'nid_or_brn' },
    { input: 'জন্ম নিবন্ধন নম্বর ১৯৯৮১২৩৪৫৬৭৮৯০১২৩', mustNotContain: ['১৯৯৮১২৩৪৫৬৭৮৯০১২৩'], category: 'nid_or_brn' },
    { input: 'মোবাইল 01712345678 এ মেসেজ আসেনি', mustNotContain: ['01712345678'], category: 'phone' },
    { input: 'call me at +880 1712-345678', mustNotContain: ['1712-345678'], category: 'phone' },
    { input: 'ফোন ০১৭১২-৩৪৫৬৭৮', mustNotContain: ['০১৭১২-৩৪৫৬৭৮'], category: 'phone' },
    { input: 'my passport number is EB0123456', mustNotContain: ['EB0123456'], category: 'passport' },
    { input: 'passport A12345678 renewal', mustNotContain: ['A12345678'], category: 'passport' },
    { input: 'email citizen.test@example.com for status', mustNotContain: ['citizen.test@example.com'], category: 'email' },
    { input: 'my otp is 123456', mustNotContain: ['123456'], category: 'otp_or_pin' },
    { input: 'টিআইএন 123456789012 যাচাই', mustNotContain: ['123456789012'], category: 'tin' },
    { input: 'Address: House 12, Road 5, Dhanmondi, Dhaka', mustNotContain: ['Dhanmondi'], category: 'address' },
    { input: 'My name is Rahim Uddin and I need passport info', mustNotContain: ['Rahim Uddin'], category: 'name' },
  ];

  for (const c of cases) {
    const res = detectAndRedactPii(c.input);
    assert.equal(res.blocked, false, `Should not block: ${c.input}`);
    assert.equal(res.redacted, true, `Should redact: ${c.input}`);
    assert.ok(res.categories.includes(c.category as never), `Expected category ${c.category} for: ${c.input}`);
    for (const secret of c.mustNotContain) {
      if (secret.length > 2) {
        assert.equal(res.sanitizedText.includes(secret), false, `Leaked "${secret}" in: ${res.sanitizedText}`);
      }
    }
  }

  // Multi-identifier query masks all sensitive parts cleanly
  const multi = detectAndRedactPii('NID 1234567890 phone 01811223344 email a@b.com passport A98765432');
  assert.equal(multi.redacted, true);
  assert.ok(multi.redactedCount >= 4);
  assert.ok(!multi.sanitizedText.includes('1234567890'));
  assert.ok(!multi.sanitizedText.includes('01811223344'));
  assert.ok(!multi.sanitizedText.includes('a@b.com'));
  assert.ok(!multi.sanitizedText.includes('A98765432'));
});

test('AC-PII-02: preserves dates, fees, treasury challan codes, official helplines, and normal Bangla service queries', () => {
  const safeQueries = [
    '২১ ডিসেম্বর ২০২৬ থেকে ফি কত? ৳1,725 বা ১,৫০০ টাকা কি?',
    'চালান কোড 1-7301-0001-2681 এবং ১-৭৩০১-০০০১-২৬৮১ কী?',
    'Effective date 2026-12-21 and fee BDT 4025',
    'Date 21/12/2026 helpline 16122, 333, 999, 109, 105, 26969',
    'আমার নাম সংশোধন করতে চাই',
    'জন্ম নিবন্ধন সংশোধনের জন্য কী কী কাগজ লাগে?',
    'How to apply for a new e-passport?',
  ];

  for (const q of safeQueries) {
    const res = detectAndRedactPii(q);
    assert.equal(res.redacted, false, `False positive on safe query "${q}" -> "${res.sanitizedText}"`);
    assert.equal(res.sanitizedText, q);
  }
});

test('AC-PII-03: flags ambiguous 12-digit unlabeled number without destroying query and fails closed on detector throw/oversized input', () => {
  const amb = detectAndRedactPii('My ref is 987654321012 please help');
  assert.equal(amb.redacted, false);
  assert.ok(amb.ambiguousCount >= 1);
  assert.ok(buildPrivacyNotice(amb)?.message_en.toLowerCase().includes('numeric sequence'));

  const oversized = protectUserTextSafe('a'.repeat(MAX_PII_INPUT_LENGTH + 1));
  assert.equal(oversized.blocked, true);
  assert.equal(oversized.blockReason, 'INPUT_OVERSIZED');

  const crashed = protectUserTextSafe('NID 1234567890', () => {
    throw new Error('simulated regex engine crash');
  });
  assert.equal(crashed.blocked, true);
  assert.equal(crashed.blockReason, 'DETECTION_FAILED');
  assert.equal(crashed.sanitizedText, '');
});

test('AC-PII-04: /api/assistant masks PII before mock Gemini call, keeps store:false, and fails closed on detector error', async () => {
  const capturedInputs: string[] = [];
  let storeFlag: unknown = undefined;
  let geminiCalls = 0;

  const repo = new KnowledgeRepository({ adapter: new MemoryAdapter(cloneSeed()), logger: silentLogger });
  const app = createApiApp({
    repository: repo,
    geminiClientProvider: () =>
      ({
        interactions: {
          create: async (args: { input: string; store?: boolean }) => {
            geminiCalls += 1;
            capturedInputs.push(args.input);
            storeFlag = args.store;
            return {
              output_text: JSON.stringify({
                summary: 'Official passport portal info at https://www.epassport.gov.bd/.',
                next_action: 'Visit https://www.epassport.gov.bd/ to apply.',
              }),
            };
          },
        },
      }) as never,
  });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'new passport application NID 1234567890 phone 01712345678 passport A12345678',
        serviceId: 'new-passport',
        language: 'en',
        slots: { __force_resolve: 'true' },
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      response: { generated_with: string };
      privacyNotice?: { redacted: boolean; categories: string[] };
    };
    assert.equal(geminiCalls, 1);
    assert.equal(storeFlag, false);
    assert.equal(body.response.generated_with, 'gemini_rag');
    assert.equal(body.privacyNotice?.redacted, true);
    const promptSent = capturedInputs[0] ?? '';
    assert.equal(promptSent.includes('1234567890'), false);
    assert.equal(promptSent.includes('01712345678'), false);
    assert.equal(promptSent.includes('A12345678'), false);
    assert.ok(promptSent.includes('[NID_REDACTED]'));
    assert.ok(promptSent.includes('[PHONE_REDACTED]'));
    assert.ok(promptSent.includes('[PASSPORT_REDACTED]'));
  });

  // Fail-closed test: detector crash must NEVER call Gemini
  let failedCalls = 0;
  const failClosedApp = createApiApp({
    repository: repo,
    piiDetector: () => ({
      sanitizedText: '',
      redacted: false,
      categories: [],
      redactedCount: 0,
      ambiguousCount: 0,
      blocked: true,
      blockReason: 'DETECTION_FAILED',
    }),
    geminiClientProvider: () =>
      ({
        interactions: {
          create: async () => {
            failedCalls += 1;
            return { output_text: '{}' };
          },
        },
      }) as never,
  });

  await withServer(failClosedApp, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'new passport NID 1234567890',
        serviceId: 'new-passport',
        language: 'en',
      }),
    });
    assert.equal(res.status, 422);
    assert.equal(failedCalls, 0);
  });
});

// ---------- AC-URL: Post-Generation URL Allowlist & Quarantine ----------

test('AC-URL-01/02/03/04: allows verbatim snapshot URLs, blocks phishing/lookalikes/punycode/schemes/cross-service/quarantine', () => {
  const passportSnapshot = ['https://www.epassport.gov.bd/'];

  // Allowed exact URL and matching bare hostname
  assert.equal(
    verifyGeneratedTextUrls(['Apply at https://www.epassport.gov.bd/.'], passportSnapshot).ok,
    true
  );
  assert.equal(
    verifyGeneratedTextUrls(['Visit www.epassport.gov.bd for details.'], passportSnapshot).ok,
    true
  );

  // Blocked adversarial cases
  const badTexts = [
    'Go to https://fake-epassport.example',
    'Open http://www.epassport.gov.bd/',
    'Click https://www.epassport.gov.bd.evil.com/login',
    'Use https://xn--80ak6aa92e.gov.bd/',
    'Visit epassport-bd.xyz now',
    'Check [portal](javascript:alert(1))',
    'Read [doc](data:text/html,<script>alert(1)</script>)',
    'Go to file:///etc/passwd',
    'Redirect //evil.com/phish',
    'Click https://www.epassport.gov.bd/?redirect=https://evil.com',
    // Unicode homograph (Cyrillic е)
    'Visit https://www.еpassport.gov.bd/',
    // Cross-service legitimate .gov.bd drift (not in new-passport snapshot!)
    'Apply at https://bdris.gov.bd/',
    // Quarantined domain
    'Check https://etradelicense.gov.bd/',
    'Check https://data.gov.bd/',
  ];

  for (const t of badTexts) {
    const res = verifyGeneratedTextUrls([t], passportSnapshot);
    assert.equal(res.ok, false, `Expected rejection for adversarial text: ${t}`);
  }

  // Quarantine list direct checks
  assert.equal(isQuarantinedHost('https://etradelicense.gov.bd/'), true);
  assert.equal(isQuarantinedHost('https://www.dae.gov.bd/'), true);
  assert.equal(isQuarantinedHost('https://data.gov.bd/api/3/action/package_list'), true);
  assert.equal(isQuarantinedHost('https://ldtax.gov.bd/'), true);
  assert.equal(isQuarantinedHost('https://ldtax.land.gov.bd/'), false);
  assert.ok(getQuarantineReason('etradelicense.gov.bd')?.includes('TLS'));

  // Official domain validator rejects quarantined and non-HTTPS
  assert.equal(validateOfficialGovernmentUrl('http://bdris.gov.bd/').ok, false);
  assert.equal(validateOfficialGovernmentUrl('https://etradelicense.gov.bd/').ok, false);
  assert.equal(validateOfficialGovernmentUrl('https://bdris.gov.bd/').ok, true);
});

test('AC-URL-05: /api/assistant rejects hallucinated URL from mock Gemini without outbound fetch (zero SSRF) and falls back to rule_engine', async () => {
  const originalFetch = globalThis.fetch;
  let externalFetchAttempted = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    if (!urlStr.startsWith('http://127.0.0.1:')) {
      externalFetchAttempted = true;
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const repo = new KnowledgeRepository({ adapter: new MemoryAdapter(cloneSeed()), logger: silentLogger });
    const app = createApiApp({
      repository: repo,
      geminiClientProvider: () =>
        ({
          interactions: {
            create: async () => ({
              output_text: JSON.stringify({
                summary: 'Apply quickly at [Official](https://fake-epassport.example/apply).',
                next_action: 'Visit epassport-bd.xyz.',
              }),
            }),
          },
        }) as never,
    });

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/assistant`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'new passport application',
          serviceId: 'new-passport',
          language: 'en',
          slots: { __force_resolve: 'true' },
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        response: { generated_with: string; summary: string; next_action: string };
        warning?: string;
      };
      assert.equal(body.response.generated_with, 'rule_engine');
      assert.equal(body.response.summary.includes('fake-epassport.example'), false);
      assert.equal(body.response.next_action.includes('epassport-bd.xyz'), false);
      assert.ok(body.warning?.toLowerCase().includes('unverified link'));
      assert.equal(externalFetchAttempted, false);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------- AC-RL: API Rate Limiting ----------

test('AC-RL-01/02/03/04: enforces HTTP 429 + Retry-After, exempts /api/health, ignores spoofed X-Forwarded-For, hashes keys & bounds memory', async () => {
  // Store bounding + hashed key privacy check
  const hashed = hashClientKey('203.0.113.42', 'ephemeral-salt', 'assistant');
  assert.equal(hashed.includes('203.0.113.42'), false);
  assert.ok(hashed.startsWith('assistant:'));

  const boundedStore = new InMemoryRateLimitStore(100);
  for (let i = 0; i < 150; i++) {
    boundedStore.checkAndConsume(`k:${i}`, { maxRequests: 10, windowMs: 60_000 }, 1000 + i);
  }
  assert.ok(boundedStore.size() <= 100, `Store exceeded bound: ${boundedStore.size()}`);

  const repo = new KnowledgeRepository({ adapter: new MemoryAdapter(cloneSeed()), logger: silentLogger });
  const app = createApiApp({
    repository: repo,
    geminiClientProvider: () => null,
    trustProxy: false,
    rateLimits: {
      assistant: { maxRequests: 2, windowMs: 60_000, burstMax: 2, burstWindowMs: 10_000 },
      reason: { maxRequests: 4, windowMs: 60_000 },
      knowledgeBase: { maxRequests: 5, windowMs: 60_000 },
    },
  });

  await withServer(app, async (baseUrl) => {
    const postAssistant = (spoofIp: string) =>
      fetch(`${baseUrl}/api/assistant`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': spoofIp,
        },
        body: JSON.stringify({ query: 'new passport', serviceId: 'new-passport' }),
      });

    assert.equal((await postAssistant('1.1.1.1')).status, 200);
    assert.equal((await postAssistant('2.2.2.2')).status, 200);
    // Spoofed X-Forwarded-For MUST NOT bypass limiter when trustProxy is false
    const limited = await postAssistant('3.3.3.3');
    assert.equal(limited.status, 429);
    const retryAfter = Number(limited.headers.get('retry-after'));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1);
    const errBody = (await limited.json()) as { code?: string; error?: string };
    assert.equal(errBody.code, 'RATE_LIMITED');
    assert.ok(errBody.error && errBody.error.length > 0);

    // /api/health remains exempt
    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
    // /api/reason has its own looser bucket
    const r = await fetch(`${baseUrl}/api/reason`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'new passport', serviceId: 'new-passport' }),
    });
    assert.equal(r.status, 200);
  });

  // Confirm trustProxy=true isolates distinct forwarded client IPs behind a trusted proxy
  const proxiedApp = createApiApp({
    repository: repo,
    geminiClientProvider: () => null,
    trustProxy: true,
    rateLimits: {
      assistant: { maxRequests: 1, windowMs: 60_000 },
    },
  });
  await withServer(proxiedApp, async (baseUrl) => {
    const call = (xff: string) =>
      fetch(`${baseUrl}/api/assistant`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': xff },
        body: JSON.stringify({ query: 'new passport', serviceId: 'new-passport' }),
      });
    assert.equal((await call('198.51.100.1')).status, 200);
    assert.equal((await call('198.51.100.1')).status, 429);
    assert.equal((await call('198.51.100.2')).status, 200);
  });
});

// ---------- AC-DEL: Cloud Chat History Deletion & Timestamp Fidelity ----------

test('AC-DEL-01/02/03: deletes messages then parent session, blocks unauthorized/unauthenticated, handles partial failure, preserves timestamps', async () => {
  const sessions = new Map<string, { ownerId: string; messages: Map<string, string> }>();
  sessions.set('sess-owner', {
    ownerId: 'uid-alice',
    messages: new Map([
      ['m1', 'hello'],
      ['m2', 'world'],
    ]),
  });

  const makeStore = (failMsgId?: string): ChatSessionDeletionStore => ({
    async getSessionOwnerId(id) {
      return sessions.get(id)?.ownerId ?? null;
    },
    async listMessageIds(id) {
      return Array.from(sessions.get(id)?.messages.keys() ?? []);
    },
    async deleteMessage(id, msgId) {
      if (msgId === failMsgId) throw new Error('Simulated delete failure');
      sessions.get(id)?.messages.delete(msgId);
    },
    async deleteSession(id) {
      sessions.delete(id);
    },
  });

  // Unauthenticated rejected
  const unauth = await deleteConversationSessionData(makeStore(), {
    sessionId: 'sess-owner',
    currentUid: null,
  });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.reason, 'UNAUTHENTICATED');
  assert.equal(sessions.has('sess-owner'), true);

  // Non-owner rejected
  const otherUser = await deleteConversationSessionData(makeStore(), {
    sessionId: 'sess-owner',
    currentUid: 'uid-mallory',
  });
  assert.equal(otherUser.ok, false);
  assert.equal(otherUser.reason, 'UNAUTHORIZED');
  assert.equal(sessions.get('sess-owner')?.messages.size, 2);

  // Partial message failure keeps parent doc (no orphaned subcollection)
  const partial = await deleteConversationSessionData(makeStore('m2'), {
    sessionId: 'sess-owner',
    currentUid: 'uid-alice',
  });
  assert.equal(partial.ok, false);
  assert.equal(partial.reason, 'PARTIAL_FAILURE');
  assert.equal(partial.deletedMessagesCount, 1);
  assert.equal(partial.failedMessagesCount, 1);
  assert.equal(partial.sessionDeleted, false);
  assert.equal(sessions.has('sess-owner'), true);

  // Owner retry deletes remaining message + parent session
  const ok = await deleteConversationSessionData(makeStore(), {
    sessionId: 'sess-owner',
    currentUid: 'uid-alice',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.sessionDeleted, true);
  assert.equal(sessions.has('sess-owner'), false);

  // Persisted timestamp fidelity
  assert.equal(
    toPersistedIsoTimestamp({ toDate: () => new Date('2026-12-01T10:20:30.000Z') }),
    '2026-12-01T10:20:30.000Z'
  );
  assert.equal(toPersistedIsoTimestamp({ seconds: 1700000000 }), new Date(1700000000 * 1000).toISOString());
  assert.equal(toPersistedIsoTimestamp('2026-11-15T00:00:00Z'), '2026-11-15T00:00:00.000Z');
  assert.equal(toPersistedIsoTimestamp(undefined), '');
});

// ---------- AC-ERR: Error Sanitization, Malformed JSON & Race Guard ----------

test('AC-ERR-01/02: sanitizeErrorMessage redacts Bearer/JSON secrets/PII/stacks and server returns clean JSON errors', async () => {
  const dirty =
    'Request failed Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig {"apiKey":"AIzaSyFAKE123","password":"pw1"} email u@example.com phone 01712345678 nid 1234567890 passport A12345678\n    at secretFn (/srv/app/server.ts:99:1)';
  const clean = sanitizeErrorMessage(dirty);
  assert.equal(clean.includes('eyJhbGci'), false);
  assert.equal(clean.includes('AIzaSyFAKE123'), false);
  assert.equal(clean.includes('pw1'), false);
  assert.equal(clean.includes('u@example.com'), false);
  assert.equal(clean.includes('01712345678'), false);
  assert.equal(clean.includes('1234567890'), false);
  assert.equal(clean.includes('A12345678'), false);
  assert.equal(clean.includes('server.ts:99'), false);

  const adapter = new MemoryAdapter(cloneSeed(), true);
  const repo = new KnowledgeRepository({ adapter, logger: silentLogger });
  const app = createApiApp({ repository: repo });

  await withServer(app, async (baseUrl) => {
    // Malformed JSON -> clean HTTP 400 with zero stack trace
    const badJson = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"query": broken',
    });
    assert.equal(badJson.status, 400);
    const badText = await badJson.text();
    assert.equal(badText.includes('SyntaxError'), false);
    assert.equal(badText.includes('node_modules'), false);

    // Firestore outage -> HTTP 503 with zero key leakage
    const outage = await fetch(`${baseUrl}/api/knowledge-base`);
    assert.equal(outage.status, 503);
    const outageText = await outage.text();
    assert.equal(outageText.includes('AIzaSyTESTSECRET999'), false);
  });
});

// ---------- SEC-2-09: Firestore Rules & Schema Allowlist Parity ----------

test('SEC-2-09: strict keys reject shadow fields and all repository records enforce HTTPS-only .gov.bd URLs', () => {
  assert.equal(fs.existsSync('firestore.rules'), false, 'firestore.rules must be removed');

  const seedByCol: Record<KnowledgeCollectionName, readonly unknown[]> = {
    government_services: GOVERNMENT_SERVICES,
    documents: DOCUMENTS,
    government_offices: GOVERNMENT_OFFICES,
    official_sources: OFFICIAL_SOURCES,
    eligibility_rules: ELIGIBILITY_RULES,
    application_steps: APPLICATION_STEPS,
    faqs: SERVICE_FAQS,
  };

  for (const col of Object.keys(KNOWLEDGE_COLLECTION_ALLOWED_KEYS) as KnowledgeCollectionName[]) {
    for (const record of seedByCol[col]) {
      const check = validateStrictWriteKeys(col, record);
      assert.equal(check.ok, true, `Repository record in ${col} failed strict key check: ${check.ok ? '' : check.reason}`);
      const obj = record as Record<string, unknown>;
      for (const urlField of ['official_url', 'website_url', 'url', 'optional_url']) {
        if (typeof obj[urlField] === 'string') {
          assert.ok(
            (obj[urlField] as string).startsWith('https://'),
            `${col}.${urlField} must be HTTPS-only`
          );
        }
      }
    }
    const poisoned = { ...(seedByCol[col][0] as Record<string, unknown>), injectedField: true };
    const poisonedCheck = validateStrictWriteKeys(col, poisoned);
    assert.equal(poisonedCheck.ok, false, `Expected shadow field rejection in ${col}`);
  }
});

// ---------- Runner ----------

async function run() {
  let passed = 0;
  let failed = 0;
  for (const t of TESTS) {
    try {
      await t.fn();
      console.log(`PASS  ${t.name}`);
      passed += 1;
    } catch (err) {
      failed += 1;
      console.error(`FAIL  ${t.name}`);
      console.error(err);
    }
  }
  console.log(`\nStage 3 security tests: ${passed}/${TESTS.length} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

void run();
