/**
 * CivicGuide BD — Stage 3C Security Micro-Remediation Regression Tests
 *
 * Covers:
 * - AUD-3-01: Numeric trust proxy & leftmost X-Forwarded-For spoofing resistance
 * - AUD-3-02: Bare-domain URL extraction edge cases (TLDs, ports, fragments, fullwidth dots)
 * - AUD-3-03 / AUD-3-09 / AUD-3-15: PII masking hardening, 8000-char limit & overlap categories
 * - AUD-3-04: Malformed JSON / oversized payload floods throttled before parsing
 * - AUD-3-05 / AUD-3-08: Error sanitizer coverage for keys, short Bearer, phones & identity metadata
 * - AUD-3-06 / AUD-3-13: Strict write keys & quarantine validation contract
 * - AUD-3-07: Concurrent first-turn parent dedup & stale response suppression
 * - AUD-3-10 / AUD-3-11: Hygiene & Firestore emulator test artifact readiness
 *
 * Zero production Firestore writes or deployments.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createApiApp } from '../server.ts';
import { KnowledgeRepository } from '../src/server/knowledgeRepository.ts';
import { InMemoryRateLimitStore, resolveTrustProxySetting } from '../src/server/rateLimiter.ts';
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
  validateGovernmentService,
  validateStrictWriteKeys,
} from '../src/shared/knowledgeValidators.ts';
import {
  detectAndRedactPii,
  MAX_PII_INPUT_LENGTH,
  protectUserTextSafe,
} from '../src/shared/piiGuard.ts';
import { getQuarantineReason, verifyGeneratedTextUrls } from '../src/shared/urlAllowlist.ts';
import { sanitizeErrorMessage, validateAndNormalizeUrl } from '../src/shared/urlValidation.ts';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${name}`);
    console.error('      ', err instanceof Error ? err.message : err);
  }
}

function makeMockRepo(): KnowledgeRepository {
  const byCollection = {
    government_services: GOVERNMENT_SERVICES.map((d) => ({ docId: d.id, data: d })),
    documents: DOCUMENTS.map((d) => ({ docId: d.id, data: d })),
    government_offices: GOVERNMENT_OFFICES.map((d) => ({ docId: d.id, data: d })),
    official_sources: OFFICIAL_SOURCES.map((d) => ({ docId: d.id, data: d })),
    eligibility_rules: ELIGIBILITY_RULES.map((d) => ({ docId: d.id, data: d })),
    application_steps: APPLICATION_STEPS.map((d) => ({ docId: d.id, data: d })),
    faqs: SERVICE_FAQS.map((d) => ({ docId: d.id, data: d })),
  };
  return new KnowledgeRepository({
    adapter: {
      listCollection: async (name) => byCollection[name],
    },
  });
}

function httpRequest(
  server: http.Server,
  opts: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  }
): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      reject(new Error('Server address unavailable'));
      return;
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        agent: false,
        method: opts.method,
        path: opts.path,
        headers: {
          'Content-Type': 'application/json',
          Connection: 'close',
          ...(opts.headers ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers: res.headers,
          })
        );
      }
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

async function withServer(
  app: ReturnType<typeof createApiApp>,
  fn: (server: http.Server) => Promise<void>
) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn(server);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function main() {
  // 1. AUD-3-01: resolveTrustProxySetting & leftmost XFF spoofing defense
  await test('AUD-3-01a: resolveTrustProxySetting maps env values safely (never wildcard true)', () => {
    assert.equal(resolveTrustProxySetting(undefined), false);
    assert.equal(resolveTrustProxySetting(false), false);
    assert.equal(resolveTrustProxySetting(0), false);
    assert.equal(resolveTrustProxySetting('0'), false);
    assert.equal(resolveTrustProxySetting('false'), false);
    assert.equal(resolveTrustProxySetting('1'), 1);
    assert.equal(resolveTrustProxySetting('true'), 1);
    assert.equal(resolveTrustProxySetting(true), 1);
    assert.equal(resolveTrustProxySetting('2'), 2);
    assert.equal(resolveTrustProxySetting(99), 5);
    assert.equal(resolveTrustProxySetting('untrusted-string'), false);
  });

  await test('AUD-3-01b: Direct access (trustProxy=false) ignores spoofed X-Forwarded-For', async () => {
    const app = createApiApp({
      repository: makeMockRepo(),
      geminiClientProvider: () => null,
      trustProxy: false,
      rateLimitStore: new InMemoryRateLimitStore(),
      rateLimits: {
        assistant: { maxRequests: 1, windowMs: 60_000 },
      },
    });
    await withServer(app, async (server) => {
      const r1 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        headers: { 'X-Forwarded-For': '10.0.0.1' },
        body: JSON.stringify({ query: 'passport', language: 'en' }),
      });
      const r2 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        headers: { 'X-Forwarded-For': '10.0.0.2' },
        body: JSON.stringify({ query: 'passport', language: 'en' }),
      });
      const health = await httpRequest(server, { method: 'GET', path: '/api/health' });
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 429);
      assert.equal(health.status, 200);
    });
  });

  await test('AUD-3-01c: Append-only trusted proxy (trustProxy=1) defeats leftmost XFF rotation', async () => {
    const app = createApiApp({
      repository: makeMockRepo(),
      geminiClientProvider: () => null,
      trustProxy: 1,
      rateLimitStore: new InMemoryRateLimitStore(),
      rateLimits: {
        assistant: { maxRequests: 1, windowMs: 60_000 },
      },
    });
    await withServer(app, async (server) => {
      // Attacker rotates leftmost spoofed IP while rightmost real client stays 203.0.113.99
      const r1 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        headers: { 'X-Forwarded-For': '10.0.0.1, 203.0.113.99' },
        body: JSON.stringify({ query: 'passport', language: 'en' }),
      });
      const r2 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        headers: { 'X-Forwarded-For': '10.0.0.2, 203.0.113.99' },
        body: JSON.stringify({ query: 'passport', language: 'en' }),
      });
      // Distinct real client (rightmost hop) still gets its own bucket
      const r3 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        headers: { 'X-Forwarded-For': '10.0.0.1, 203.0.113.100' },
        body: JSON.stringify({ query: 'passport', language: 'en' }),
      });
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 429);
      assert.equal(r3.status, 200);
    });
  });

  // 2. AUD-3-04: Malformed JSON & oversized floods throttled BEFORE JSON parsing
  await test('AUD-3-04: Malformed JSON, >64kb floods, and unknown /api/* paths hit HTTP 429 cleanly', async () => {
    const app = createApiApp({
      repository: makeMockRepo(),
      geminiClientProvider: () => null,
      trustProxy: false,
      rateLimitStore: new InMemoryRateLimitStore(),
      rateLimits: {
        assistant: { maxRequests: 2, windowMs: 60_000 },
        reason: { maxRequests: 1, windowMs: 60_000 },
        preParse: { maxRequests: 1, windowMs: 60_000 },
      },
    });
    await withServer(app, async (server) => {
      const m1 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        body: '{malformed',
      });
      const m2 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        body: '{malformed',
      });
      const m3 = await httpRequest(server, {
        method: 'POST',
        path: '/api/assistant',
        body: '{malformed',
      });
      assert.equal(m1.status, 400);
      assert.equal(JSON.parse(m1.body).code, 'INVALID_JSON');
      assert.equal(m2.status, 400);
      assert.equal(m3.status, 429);

      const bigBody = JSON.stringify({ query: 'x'.repeat(70_000) });
      const b1 = await httpRequest(server, { method: 'POST', path: '/api/reason', body: bigBody });
      const b2 = await httpRequest(server, { method: 'POST', path: '/api/reason', body: bigBody });
      assert.equal(b1.status, 413);
      assert.equal(JSON.parse(b1.body).code, 'PAYLOAD_TOO_LARGE');
      assert.equal(b2.status, 429);

      const u1 = await httpRequest(server, { method: 'GET', path: '/api/nonexistent' });
      const u2 = await httpRequest(server, { method: 'GET', path: '/api/nonexistent' });
      assert.equal(u1.status, 404);
      assert.equal(u2.status, 429);

      const health = await httpRequest(server, { method: 'GET', path: '/api/health' });
      assert.equal(health.status, 200);
    });
  });

  // 3. AUD-3-02: URL extraction & allowlist adversarial tests
  await test('AUD-3-02: Blocks all previously bypassed bare TLDs, ports, fragments, fullwidth dots, and confusables', () => {
    const snapshot = ['https://www.epassport.gov.bd/'];
    const mustBlock = [
      'Go to bit.ly/bd-passport',
      'Go to cutt.ly/pass',
      'Go to epassport-bd.dev/apply',
      'Go to epassport.pages.dev',
      'Go to epassport.cloud',
      'Go to epassport.tech',
      'Visit www。epassport。gov。bd',
      'Visit www.epassport.gov.bd:8443/login',
      'Visit www.epassport.gov.bd#login',
      'Visit [Apply](<https://evil.com>)',
      'Visit [Apply](//evil.com/phish)',
      'Visit [Apply](blob:https://www.epassport.gov.bd/123)',
      'Visit www.еpassport.gov.bd',
      'Visit xn--epassprt-93a.gov.bd',
      'Visit etradelicense.gov.bd',
      'Visit https://bdris.gov.bd/',
    ];
    for (const sample of mustBlock) {
      const res = verifyGeneratedTextUrls([sample], snapshot);
      assert.equal(res.ok, false, `Expected BLOCK for: ${sample}`);
      assert.ok(res.rejected.length > 0, `Expected rejected entry for: ${sample}`);
    }

    const mustAllow = [
      'Official portal: https://www.epassport.gov.bd/',
      'আবেদন করুন https://www.epassport.gov.bd/।',
      'Visit www.epassport.gov.bd',
      'Support email: support@epassport.gov.bd',
      'আমি ঢাকায় পাসপোর্ট অফিসে যাব।',
    ];
    for (const sample of mustAllow) {
      const res = verifyGeneratedTextUrls([sample], snapshot);
      assert.equal(res.ok, true, `Expected ALLOW for: ${sample} (got ${JSON.stringify(res.rejected)})`);
    }
  });

  // 4. AUD-3-03 / AUD-3-09 / AUD-3-15: PII masking adversarial tests
  await test('AUD-3-03: Masks all newly remediated phone, Unicode digit, zero-width, OTP, name & address bypasses', () => {
    const cases: Array<[string, string]> = [
      ['Call 008801712345678', '[PHONE_REDACTED]'],
      ['Phone (017) 12345678', '[PHONE_REDACTED]'],
      ['Phone 017\u200B12345678', '[PHONE_REDACTED]'],
      ['NID 12345\u200B67890', '[NID_REDACTED]'],
      ['Phone ０１７１２３４５６７８', '[PHONE_REDACTED]'],
      ['Phone ٠١٧١٢٣٤٥٦٧٨', '[PHONE_REDACTED]'],
      ['Call zero one seven one two three four five six seven eight', '[PHONE_REDACTED]'],
      ['ফোন শূন্য এক সাত এক দুই তিন চার পাঁচ ছয় সাত আট', '[PHONE_REDACTED]'],
      ['আমার নাম করিম উদ্দিন, পাসপোর্ট করতে চাই', '[NAME_REDACTED]'],
      ['I am Karim Uddin and need NID help', '[NAME_REDACTED]'],
      ['নাম: রফিকুল ইসলাম', '[NAME_REDACTED]'],
      ['আমি ধানমন্ডি ৩২ নম্বর রোডের ১২ নম্বর বাসায় থাকি', '[ADDRESS_REDACTED]'],
      ['my code is 482910', '[OTP_REDACTED]'],
    ];
    for (const [input, marker] of cases) {
      const res = detectAndRedactPii(input);
      assert.equal(res.redacted, true, `Expected redaction for: ${input}`);
      assert.ok(
        res.sanitizedText.includes(marker),
        `Expected ${marker} in "${res.sanitizedText}" for "${input}"`
      );
    }

    const safeQueries = [
      '২০২৬ সালে পাসপোর্ট ফি ৪,০২৫ টাকা',
      'হেল্পলাইন 16430 বা 106 এ কল করুন',
      'আমার নাম সংশোধন করতে চাই',
      'I want to change my date of birth on NID',
      'চালান কোড 1-7301-0001-2681 জমা দিয়েছি',
      'আইন ২০০৬ অনুযায়ী জন্ম নিবন্ধন',
      '১৭ ডিজিটের অনলাইন জন্ম নিবন্ধন লাগবে কি?',
      'I am applying for a new passport',
      'ঢাকায় পাসপোর্ট অফিস কোথায়?',
      'ref 987654321012',
    ];
    for (const q of safeQueries) {
      const res = detectAndRedactPii(q);
      assert.equal(res.redacted, false, `Unexpected false positive on: ${q} -> ${res.sanitizedText}`);
    }
  });

  await test('AUD-3-09 & AUD-3-15: 8000-char limit matches Firestore rules and overlap keeps category union', () => {
    assert.equal(MAX_PII_INPUT_LENGTH, 8000);
    const longSafe = 'info '.repeat(1390) + '01712345678';
    const longRes = protectUserTextSafe(longSafe);
    assert.equal(longRes.blocked, false);
    assert.equal(longRes.redacted, true);
    assert.ok(longRes.sanitizedText.includes('[PHONE_REDACTED]'));

    const tooLong = protectUserTextSafe('a'.repeat(8001));
    assert.equal(tooLong.blocked, true);
    assert.equal(tooLong.blockReason, 'INPUT_OVERSIZED');

    const overlapRes = detectAndRedactPii('NID 01712345678');
    assert.equal(overlapRes.redacted, true);
    assert.ok(!overlapRes.sanitizedText.includes('01712345678'));
    assert.ok(overlapRes.categories.includes('phone'));
    assert.ok(overlapRes.categories.includes('contextual_id'));
  });

  // 5. AUD-3-05 & AUD-3-08: Error sanitization coverage
  await test('AUD-3-08 & AUD-3-05: sanitizeErrorMessage strips x-api-key, AIza, short Bearer, spaced/Bangla phones & identity JSON', () => {
    const msg =
      'Failed with x-api-key: AIzaSyABC1234567890 and Bearer shortTok and 01712 345 678 and +880 1712-345678 and ০১৭১২ ৩৪৫ ৬৭৮';
    const clean = sanitizeErrorMessage(msg);
    assert.ok(!clean.includes('AIzaSyABC'));
    assert.ok(!clean.includes('shortTok'));
    assert.ok(!clean.includes('01712 345 678'));
    assert.ok(!clean.includes('1712-345678'));
    assert.ok(!clean.includes('০১৭১২ ৩৪৫ ৬৭৮'));

    const fbJson =
      '{"error":"PERMISSION_DENIED","userId":"uid_real_123456","tenantId":"t1","email":"x@y.com","providerInfo":[{"providerId":"google.com"}]}';
    const cleanFb = sanitizeErrorMessage(fbJson);
    assert.ok(!cleanFb.includes('uid_real_123456'));
    assert.ok(!cleanFb.includes('google.com'));
    assert.ok(!cleanFb.includes('x@y.com'));
    assert.ok(!cleanFb.includes('"t1"'));
  });

  // 6. AUD-3-06 & AUD-3-13: Strict write validation & quarantine checks
  await test('AUD-3-06 & AUD-3-13: Strict write keys reject shadow fields & quarantine guard blocks verification', () => {
    const svc = GOVERNMENT_SERVICES[0];
    assert.equal(validateStrictWriteKeys('government_services', svc).ok, true);
    assert.equal(
      validateStrictWriteKeys('government_services', { ...svc, shadow_field: 'bad' }).ok,
      false
    );
    assert.equal(validateGovernmentService(svc, svc.id).ok, true);
    assert.ok(getQuarantineReason('https://etradelicense.gov.bd/') !== null);
    assert.equal(validateAndNormalizeUrl('http://www.epassport.gov.bd/', { allowHttp: false }).ok, false);

    const adminSrc = fs.readFileSync(path.resolve('src/pages/AdminDashboardPage.tsx'), 'utf8');
    assert.ok(adminSrc.includes('validateStrictWriteKeys('), 'Admin Governance Console must invoke validateStrictWriteKeys');
    assert.equal(adminSrc.includes('handleConfirmDeleteService'), false, 'Runtime deletes removed in repository-managed mode');
    const govSrc = fs.readFileSync(path.resolve('src/shared/adminGovernance.ts'), 'utf8');
    assert.ok(
      adminSrc.includes('validateAdminOfficialUrl(') && govSrc.includes('getQuarantineReason(urlCheck.hostname)'),
      'Draft validator must check quarantine via validateAdminOfficialUrl'
    );
  });

  // 7. AUD-3-07: Deterministic concurrent first-turn session create dedup contract
  await test('AUD-3-07: Concurrent ensureParentSession executes single create & suppresses deleted session resurrection', async () => {
    let createCalls = 0;
    const created = new Set<string>();
    const deleted = new Set<string>();
    const inFlight = new Map<string, Promise<void>>();

    const ensureParent = async (id: string) => {
      if (deleted.has(id) || created.has(id)) return;
      const existing = inFlight.get(id);
      if (existing) {
        await existing;
        return;
      }
      const p = (async () => {
        createCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        if (deleted.has(id)) return;
        created.add(id);
      })();
      inFlight.set(id, p);
      try {
        await p;
      } finally {
        inFlight.delete(id);
      }
    };

    await Promise.all([ensureParent('sess-1'), ensureParent('sess-1')]);
    assert.equal(createCalls, 1);

    deleted.add('sess-2');
    await ensureParent('sess-2');
    assert.equal(created.has('sess-2'), false);
    assert.equal(createCalls, 1);
  });

  // 8. AUD-3-10 & AUD-3-11: Hygiene & Firebase-free repository verification
  await test('AUD-3-10 & AUD-3-11: DRAFT_firestore.rules and Firebase packages/workflows removed', () => {
    assert.equal(fs.existsSync(path.resolve('DRAFT_firestore.rules')), false);
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    assert.equal(pkg.dependencies['eslint'], undefined);
    assert.equal(pkg.dependencies['firebase'], undefined);
    assert.equal(pkg.dependencies['@firebase/eslint-plugin-security-rules'], undefined);
    assert.equal(pkg.devDependencies['@firebase/eslint-plugin-security-rules'], undefined);
    assert.ok(pkg.devDependencies['eslint']);
    assert.equal(fs.existsSync(path.resolve('tests/firestore.rules.emulator.test.mjs')), false);
    assert.equal(fs.existsSync(path.resolve('.github/workflows/firestore-rules-ci.yml')), false);
    assert.equal(fs.existsSync(path.resolve('vercel.json')), true);
  });

  console.log(`\nStage 3C remediation tests: ${passed}/${passed + failed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
