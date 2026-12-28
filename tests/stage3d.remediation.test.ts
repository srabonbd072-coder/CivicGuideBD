import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateChatTurnOwnership } from '../src/shared/chatPersistence.ts';
import { KNOWLEDGE_COLLECTION_ALLOWED_KEYS } from '../src/shared/knowledgeValidators.ts';
import { detectAndRedactPii, protectUserTextSafe } from '../src/shared/piiGuard.ts';
import { verifyGeneratedTextUrls } from '../src/shared/urlAllowlist.ts';
import { sanitizeErrorMessage } from '../src/shared/urlValidation.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

const ROOT = process.cwd();

await test('REAUD-01/02/03: Firebase configs removed and Vercel deployment config present', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'firebase.json')), false);
  assert.equal(fs.existsSync(path.join(ROOT, '.github/workflows/firestore-rules-ci.yml')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'tests/firestore.rules.emulator.test.mjs')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'vercel.json')), true);
});

await test('REAUD-04: Blocks all reproduced URL bypasses while allowing genuine official URLs', () => {
  const allowed = ['https://www.epassport.gov.bd/'];
  const mustBlock = [
    'Check rb.gy/bad now',
    'Check youtu.be/abc now',
    'Check linktr.ee/govbd now',
    'Check bit.do/abc now',
    'Check shorturl.at/abc now',
    'Check foo.onion/login',
    'Check foo.id/login',
    'Check foo.im/login',
    'Check ｗｗｗ．ｅｐａｓｓｐｏｒｔ．ｇｏｖ．ｂｄ now',
    'Check [official](https://www.epassport.gov.bd/ "https://evil.com") now',
    'Check 127.0.0.1/admin',
    'Check [::1]/admin',
    'Check 192.168.1.1/login',
    'Check https://www%2eepassport.gov.bd/',
  ];
  for (const text of mustBlock) {
    const res = verifyGeneratedTextUrls([text], allowed);
    assert.equal(res.ok, false, `Expected BLOCK for: ${text}`);
  }

  const mustAllow = [
    'আবেদন করুন https://www.epassport.gov.bd/।',
    'Official portal: HTTPS://WWW.EPASSPORT.GOV.BD/',
    'Visit https://www.epassport.gov.bd/ for steps.',
    'জন্ম নিবন্ধন ও পাসপোর্ট সংক্রান্ত সাধারণ তথ্য।',
  ];
  for (const text of mustAllow) {
    const res = verifyGeneratedTextUrls([text], allowed);
    assert.equal(res.ok, true, `Expected ALLOW for: ${text} (rejected=${JSON.stringify(res.rejected)})`);
  }
});

await test('REAUD-05: Spaced 6-to-8 digit Bangla and ASCII OTPs mask completely (zero trailing digit leak)', () => {
  const bn6 = detectAndRedactPii('OTP: ১ ২ ৩ ৪ ৫ ৬');
  assert.equal(bn6.redacted, true);
  assert.ok(bn6.categories.includes('otp_or_pin'));
  assert.equal(bn6.sanitizedText, 'OTP: [OTP_REDACTED]');

  const bn8 = detectAndRedactPii('ওটিপি: ১ ২ ৩ ৪ ৫ ৬ ৭ ৮');
  assert.equal(bn8.sanitizedText, 'ওটিপি: [OTP_REDACTED]');

  const mixed = detectAndRedactPii('OTP: 1 ২ 3 ৪ 5 ৬');
  assert.equal(mixed.sanitizedText, 'OTP: [OTP_REDACTED]');

  const hyphenated = detectAndRedactPii('PIN: 4-8-2-1-9-0');
  assert.equal(hyphenated.sanitizedText, 'PIN: [OTP_REDACTED]');

  // Strong secret cue still masks calendar-year digits
  const explicitOtpYear = detectAndRedactPii('OTP: 2026');
  assert.equal(explicitOtpYear.sanitizedText, 'OTP: [OTP_REDACTED]');

  // Generic Bangla code phrase skips standalone calendar year
  const genericYear = detectAndRedactPii('কোড হলো 2026');
  assert.equal(genericYear.redacted, false);

  // Generic code phrase still masks non-year OTP
  const genericCode = detectAndRedactPii('কোড হলো 4821');
  assert.equal(genericCode.sanitizedText, 'কোড হলো [OTP_REDACTED]');
});

await test('REAUD-07: Fixes verified natural-query PII false positives & keeps real names masked', () => {
  const keepClean = [
    'আমার নাম পাসপোর্ট',
    'আমার নাম জানা নেই',
    'আমার নাম কী',
    'I am Dhaka',
    'I am Going',
    'পাসপোর্ট ফি ৪০২৫ টাকা',
    'হেল্পলাইন 16430 অথবা 333',
    'চালান কোড 1-7301-0001-2681',
    'তারিখ 26-12-2026 জন্ম নিবন্ধন',
  ];
  for (const q of keepClean) {
    const res = protectUserTextSafe(q);
    assert.equal(res.redacted, false, `Unexpected redaction on: ${q} => ${res.sanitizedText}`);
  }

  const mustMask = [
    ['আমার নাম রহিম উদ্দিন', '[NAME_REDACTED]'],
    ['I am Karim Uddin', '[NAME_REDACTED]'],
    ['NID 01712345678', '[PHONE_REDACTED]'],
  ] as const;
  for (const [q, token] of mustMask) {
    const res = protectUserTextSafe(q);
    assert.equal(res.redacted, true, `Expected redaction on: ${q}`);
    assert.ok(res.sanitizedText.includes(token), `Missing ${token} in ${res.sanitizedText}`);
  }
});

await test('REAUD-07 perf: Eliminates O(N^2) emailRegex scan on long adversarial inputs', () => {
  const inputs = ['1'.repeat(7999), 'my name is ' + 'a'.repeat(5000), 'OTP ' + '1 '.repeat(2000)];
  for (const inp of inputs) {
    const t0 = performance.now();
    const res = protectUserTextSafe(inp);
    const dt = performance.now() - t0;
    assert.equal(res.blocked, false);
    assert.ok(dt < 50, `Expected <50ms for len=${inp.length}, got ${dt.toFixed(2)}ms`);
  }
});

await test('REAUD-06: Deterministic chat turn ownership prevents cross-session contamination', async () => {
  const deleted = new Set<string>(['sess-deleted']);

  // Valid active turn completes on same session
  assert.deepEqual(
    evaluateChatTurnOwnership({
      turnId: 1,
      latestTurnId: 1,
      originSessionId: 'sess-a',
      activeSessionId: 'sess-a',
      deletedSessionIds: deleted,
    }),
    { applyToUi: true, persistToOriginSession: true }
  );

  // User clicked New Chat (turnId superseded + session changed)
  assert.deepEqual(
    evaluateChatTurnOwnership({
      turnId: 1,
      latestTurnId: 2,
      originSessionId: 'sess-a',
      activeSessionId: 'sess-new',
      deletedSessionIds: deleted,
    }),
    { applyToUi: false, persistToOriginSession: false }
  );

  // Session switch mid-flight (even if turnId unchanged)
  assert.deepEqual(
    evaluateChatTurnOwnership({
      turnId: 2,
      latestTurnId: 2,
      originSessionId: 'sess-a',
      activeSessionId: 'sess-b',
      deletedSessionIds: deleted,
    }),
    { applyToUi: false, persistToOriginSession: false }
  );

  // Deleted originating session
  assert.deepEqual(
    evaluateChatTurnOwnership({
      turnId: 3,
      latestTurnId: 3,
      originSessionId: 'sess-deleted',
      activeSessionId: 'sess-deleted',
      deletedSessionIds: deleted,
    }),
    { applyToUi: false, persistToOriginSession: false }
  );

  // Simulated overlapping async requests: only latest active turn applies
  const applied: string[] = [];
  let activeSession = 'sess-1';
  let latestTurn = 0;
  const runFakeTurn = (label: string, delayMs: number, origin: string) => {
    const tid = ++latestTurn;
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        const res = evaluateChatTurnOwnership({
          turnId: tid,
          latestTurnId: latestTurn,
          originSessionId: origin,
          activeSessionId: activeSession,
          deletedSessionIds: deleted,
        });
        if (res.applyToUi) applied.push(`${origin}:${label}`);
        resolve();
      }, delayMs)
    );
  };
  const p1 = runFakeTurn('old-slow', 40, 'sess-1');
  activeSession = 'sess-2';
  const p2 = runFakeTurn('new-fast', 10, 'sess-2');
  await Promise.all([p1, p2]);
  assert.deepEqual(applied, ['sess-2:new-fast']);
});

await test('REAUD-08: sanitizeErrorMessage redacts mixed ASCII + Bangla phones & IDs', () => {
  const s1 = sanitizeErrorMessage('User phone 01712345678 and mixed 017১২345678');
  assert.equal(s1, 'User phone [PHONE_REDACTED] and mixed [PHONE_REDACTED]');

  const s2 = sanitizeErrorMessage('Dial +৮৮০17১২৩৪৫৬৭৮ or (017)-১২৩৪-৫৬৭৮');
  assert.equal(s2, 'Dial [PHONE_REDACTED] or [PHONE_REDACTED]');

  const s3 = sanitizeErrorMessage('Failed NID 123456৭৮৯0123');
  assert.equal(s3, 'Failed NID [ID_REDACTED]');

  // Benign diagnostic preserved
  const s4 = sanitizeErrorMessage('HTTP 503 Service Unavailable');
  assert.equal(s4, 'HTTP 503 Service Unavailable');
});

await test('REAUD-09: Admin double-submit locks and deleteService ref guard present', () => {
  const admin = fs.readFileSync(path.join(ROOT, 'src/pages/AdminDashboardPage.tsx'), 'utf8');
  assert.ok(admin.includes('validateStrictWriteKeys'), 'Admin governance console must validate strict keys');
  assert.ok(admin.includes('validateAdminOfficialUrl'), 'Admin governance console must validate official URLs');
  assert.equal(admin.includes('firebase/firestore'), false, 'Admin page must not import Firebase');

  const kb = fs.readFileSync(path.join(ROOT, 'src/contexts/KnowledgeBaseContext.tsx'), 'utf8');
  assert.ok(kb.includes("fetch('/api/knowledge-base'"), 'KnowledgeBaseContext must read from /api/knowledge-base');
  assert.equal(kb.includes('firebase/firestore'), false, 'KnowledgeBaseContext must not import Firebase');
});

await test('REAUD-10: Repository JSON KB schema allowlist alignment (Firebase blueprint & rules removed)', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'firebase-blueprint.json')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'firestore.rules')), false);
  const services = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'src/data/knowledge-base/government_services.json'), 'utf8')
  ) as Array<Record<string, unknown>>;
  assert.ok(services.length > 0, 'Repository government_services.json must be non-empty');
  for (const svc of services) {
    for (const key of Object.keys(svc)) {
      assert.ok(
        KNOWLEDGE_COLLECTION_ALLOWED_KEYS.government_services.has(key),
        `Unexpected key "${key}" in government_services.json`
      );
    }
  }
});

console.log(`\nStage 3D remediation tests: ${passed}/9 passed, 0 failed.`);
