import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DuplicateIdError,
  executeAtomicKnowledgeSave,
  formatSaveErrorBilingual,
  isDuplicateIdError,
  validateAdminOfficialUrl,
} from '../src/shared/adminGovernance.ts';
import {
  FEE_ALLOWED_KEYS,
  KNOWLEDGE_COLLECTION_ALLOWED_KEYS,
  PROCESSING_TIME_ALLOWED_KEYS,
  validateApplicationStep,
  validateEligibilityRule,
  validateGovernmentOffice,
  validateGovernmentService,
  validateOfficialSource,
} from '../src/shared/knowledgeValidators.ts';
import { detectAndRedactPii, protectUserTextSafe } from '../src/shared/piiGuard.ts';
import { isApprovedGovBdHostname, validateOfficialGovernmentUrl } from '../src/shared/urlAllowlist.ts';
import { sanitizeErrorMessage, validateAndNormalizeUrl } from '../src/shared/urlValidation.ts';
import type {
  ApplicationStep,
  EligibilityRule,
  GovernmentOffice,
  GovernmentService,
  OfficialSource,
} from '../src/shared/types.ts';

const ROOT = process.cwd();
let passed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

const VALID_SERVICE: GovernmentService = {
  id: 'svc-test-nid',
  name_bn: 'এনআইডি সংশোধন',
  name_en: 'NID Correction',
  short_title_bn: 'এনআইডি সংশোধন',
  short_title_en: 'NID Correction',
  category: 'identity',
  description_bn: 'জাতীয় পরিচয়পত্র সংশোধনের সরকারি প্রক্রিয়া।',
  description_en: 'Official process for correcting National ID details.',
  keywords: ['nid', 'correction'],
  application_method: 'online',
  office_id: 'office-ec',
  official_url: 'https://services.nidw.gov.bd/nid-pub/',
  source_ids: ['src-nid'],
  required_document_ids: ['doc-nid'],
  eligibility_summary_bn: ['বাংলাদেশি নাগরিক'],
  eligibility_summary_en: ['Bangladeshi citizen'],
  fees: {
    status: 'pending',
    summary_bn: 'যাচাই সাপেক্ষ।',
    summary_en: 'Pending verification.',
    details_bn: ['বিস্তারিত যাচাই সাপেক্ষ।'],
    details_en: ['Details pending verification.'],
    source_id: 'src-nid',
  },
  processing_time: {
    status: 'pending',
    summary_bn: 'যাচাই সাপেক্ষ।',
    summary_en: 'Pending verification.',
  },
  last_verified: '2026-12-28',
  verification_status: 'verified',
  related_service_ids: [],
  popular: true,
  updated_at: '2026-12-28',
};

const VALID_SOURCE: OfficialSource = {
  id: 'src-nid',
  title_bn: 'এনআইডি পোর্টাল',
  title_en: 'NID Portal',
  authority_bn: 'নির্বাচন কমিশন',
  authority_en: 'Election Commission',
  url: 'https://services.nidw.gov.bd/nid-pub/',
  last_verified: '2026-12-28',
  status: 'verified',
};

const VALID_OFFICE: GovernmentOffice = {
  id: 'office-ec',
  name_bn: 'নির্বাচন কমিশন',
  name_en: 'Election Commission',
  jurisdiction_bn: 'সারাদেশ',
  jurisdiction_en: 'Nationwide',
  website_url: 'https://services.nidw.gov.bd/',
  helpline: '105',
};

const VALID_STEP: ApplicationStep = {
  id: 'step-nid-1',
  service_id: 'svc-test-nid',
  step_number: 1,
  title_bn: 'আবেদন শুরু',
  title_en: 'Start Application',
  description_bn: 'পোর্টালে লগইন করুন।',
  description_en: 'Log in to the official portal.',
  channel: 'online',
  optional_url: 'https://services.nidw.gov.bd/nid-pub/',
};

const VALID_RULE: EligibilityRule = {
  id: 'rule-nid-1',
  service_id: 'svc-test-nid',
  code: 'NID_ADULT',
  title_bn: 'প্রাপ্তবয়স্ক আবেদনকারী',
  title_en: 'Adult Applicant',
  condition_expression: 'age >= 18',
  conditions: { age_over_18: true, category: 'identity' },
  outcome_bn: 'অনলাইনে আবেদন করা যাবে।',
  outcome_en: 'Eligible to apply online.',
  applies_to_bn: '১৮ বছর বা তদূর্ধ্ব নাগরিক',
  applies_to_en: 'Citizens aged 18 and above',
  required_document_ids: ['doc-nid'],
  recommended_next_action_bn: 'পোর্টালে গিয়ে আবেদন ফরম পূরণ করুন।',
  recommended_next_action_en: 'Visit the portal and complete the application form.',
  priority: 10,
  source_id: 'src-nid',
};

// ---------- IND-4A-01: Official URL Policy ----------

await test('S4A1-01A: Official URL policy accepts valid .gov.bd HTTPS URLs and rejects bypasses/ports/non-gov hosts', () => {
  assert.equal(isApprovedGovBdHostname('services.nidw.gov.bd'), true);
  assert.equal(isApprovedGovBdHostname('bdris.gov.bd'), true);
  assert.equal(isApprovedGovBdHostname('gov.bd'), false);
  assert.equal(isApprovedGovBdHostname('epassport.gov.bd.evil.com'), false);
  assert.equal(isApprovedGovBdHostname('evil-gov.bd'), false);
  assert.equal(isApprovedGovBdHostname('services.nidw.gov.bd.'), false);
  assert.equal(isApprovedGovBdHostname('xn--epassprt-abc.gov.bd'), false);

  const valid = validateAdminOfficialUrl('https://services.nidw.gov.bd/nid-pub/', { status: 'verified' });
  assert.equal(valid.ok, true);
  assert.equal(valid.normalizedUrl, 'https://services.nidw.gov.bd/nid-pub/');

  // Default explicit HTTPS port :443 is normalized and accepted
  const defaultPort = validateAdminOfficialUrl('https://bdris.gov.bd:443/', { status: 'verified' });
  assert.equal(defaultPort.ok, true);
  assert.equal(defaultPort.normalizedUrl, 'https://bdris.gov.bd/');

  const rejectedUrls = [
    'http://services.nidw.gov.bd/',
    'https://evil-nid-portal.com/',
    'https://epassport.gov.bd.evil.com/',
    'https://gov.bd/',
    'https://services.nidw.gov.bd:8443/',
    'https://services.nidw.gov.bd:80/',
    'https://services.nidw.gov.bd:/',
    'https://services.nidw.gov.bd./',
    'https://user:pass@services.nidw.gov.bd/',
    'https://xn--epassprt-abc.gov.bd/',
    'https://epasspоrt.gov.bd/', // Cyrillic homograph
    'https://services.nidw.gov.bd/?redirect=https://evil.com/',
    'https://etradelicense.gov.bd/', // quarantined
  ];

  for (const bad of rejectedUrls) {
    assert.equal(validateAdminOfficialUrl(bad, { status: 'verified' }).ok, false, `Admin URL must reject ${bad}`);
    assert.equal(validateOfficialGovernmentUrl(bad).ok, false, `Allowlist URL must reject ${bad}`);
    assert.equal(
      validateAndNormalizeUrl(bad, { allowHttp: false, rejectNonDefaultPort: true }).ok &&
        bad !== 'https://evil-nid-portal.com/' &&
        bad !== 'https://epassport.gov.bd.evil.com/' &&
        bad !== 'https://gov.bd/' &&
        bad !== 'https://xn--epassprt-abc.gov.bd/' &&
        bad !== 'https://epasspоrt.gov.bd/' &&
        bad !== 'https://services.nidw.gov.bd/?redirect=https://evil.com/' &&
        bad !== 'https://etradelicense.gov.bd/',
      false,
      `Structural port/trailing-dot check failed for ${bad}`
    );
  }

  // Downgrade path still allowed for existing quarantined host when status !== verified
  assert.equal(
    validateAdminOfficialUrl('https://etradelicense.gov.bd/', {
      status: 'outdated',
      allowQuarantinedForDowngrade: true,
    }).ok,
    true
  );
  assert.equal(
    validateAdminOfficialUrl('https://etradelicense.gov.bd/', {
      status: 'verified',
      allowQuarantinedForDowngrade: true,
    }).ok,
    false
  );
});

await test('S4A1-01B: All KB validators reject non-.gov.bd, :8443, punycode, and quarantined verified URLs', () => {
  assert.equal(validateOfficialSource({ ...VALID_SOURCE, url: 'https://phish.example/' }).ok, false);
  assert.equal(validateOfficialSource({ ...VALID_SOURCE, url: 'https://services.nidw.gov.bd:8443/' }).ok, false);
  assert.equal(
    validateOfficialSource({ ...VALID_SOURCE, url: 'https://etradelicense.gov.bd/', status: 'verified' }).ok,
    false
  );
  assert.equal(
    validateOfficialSource({ ...VALID_SOURCE, url: 'https://etradelicense.gov.bd/', status: 'outdated' }).ok,
    true
  );
  assert.equal(
    validateGovernmentService({ ...VALID_SERVICE, official_url: 'https://phish.example/' }).ok,
    false
  );
  assert.equal(
    validateGovernmentService({
      ...VALID_SERVICE,
      official_url: 'https://etradelicense.gov.bd/',
      verification_status: 'verified',
    }).ok,
    false
  );
  assert.equal(
    validateGovernmentOffice({ ...VALID_OFFICE, website_url: 'https://services.nidw.gov.bd:8443/' }).ok,
    false
  );
  assert.equal(
    validateApplicationStep({ ...VALID_STEP, optional_url: 'https://epassport.gov.bd.evil.com/' }).ok,
    false
  );

  const adminPage = fs.readFileSync(path.join(ROOT, 'src/pages/AdminDashboardPage.tsx'), 'utf8');
  assert.ok(adminPage.includes('validateAdminOfficialUrl('));
  assert.equal(adminPage.includes('validateAndNormalizeUrl('), false);
});

// ---------- IND-4A-02: Duplicate ID / Atomic Create-Only ----------

await test('S4A1-02: executeAtomicKnowledgeSave prevents silent overwrite and handles concurrent creates', async () => {
  const store = new Map<string, Record<string, unknown>>();
  let chain = Promise.resolve();

  const runTx = async (col: string, id: string, data: Record<string, unknown>, isNew: boolean) => {
    const task = chain.then(async () => {
      await executeAtomicKnowledgeSave(
        {
          getExists: async (c, d) => store.has(`${c}/${d}`),
          set: (c, d, payload) => {
            store.set(`${c}/${d}`, payload);
          },
        },
        col,
        id,
        data,
        isNew
      );
    });
    chain = task.catch(() => {});
    return task;
  };

  // 1. Create new ID succeeds
  await runTx('official_sources', 'src-1', { id: 'src-1', v: 1 }, true);
  assert.deepEqual(store.get('official_sources/src-1'), { id: 'src-1', v: 1 });

  // 2. Duplicate create fails with DuplicateIdError and does NOT overwrite
  await assert.rejects(
    () => runTx('official_sources', 'src-1', { id: 'src-1', v: 2 }, true),
    (err: unknown) => {
      assert.ok(err instanceof DuplicateIdError);
      assert.equal(isDuplicateIdError(err), true);
      return true;
    }
  );
  assert.deepEqual(store.get('official_sources/src-1'), { id: 'src-1', v: 1 });

  // 3. Concurrent duplicate creates -> exactly 1 succeeds, 1 fails
  const settled = await Promise.allSettled([
    runTx('documents', 'doc-race', { id: 'doc-race', winner: 'A' }, true),
    runTx('documents', 'doc-race', { id: 'doc-race', winner: 'B' }, true),
  ]);
  const fulfilled = settled.filter((r) => r.status === 'fulfilled');
  const rejected = settled.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(isDuplicateIdError((rejected[0] as PromiseRejectedResult).reason), true);

  // 4. Legitimate update succeeds on existing ID; fails if doc is missing
  await runTx('official_sources', 'src-1', { id: 'src-1', v: 3 }, false);
  assert.deepEqual(store.get('official_sources/src-1'), { id: 'src-1', v: 3 });
  await assert.rejects(
    () => runTx('official_sources', 'src-deleted', { id: 'src-deleted', v: 1 }, false),
    /DOCUMENT_NOT_FOUND/
  );

  // 5. Bilingual message formatting
  const msgEn = formatSaveErrorBilingual(new DuplicateIdError('official_sources', 'src-1'), (_bn, en) => en);
  const msgBn = formatSaveErrorBilingual(new DuplicateIdError('official_sources', 'src-1'), (bn) => bn);
  assert.ok(msgEn.includes('src-1') && msgEn.includes('already exists'));
  assert.ok(msgBn.includes('src-1'));

  // 6. Runtime Firestore transactions removed; KnowledgeBaseContext is read-only API client
  const ctxText = fs.readFileSync(path.join(ROOT, 'src/contexts/KnowledgeBaseContext.tsx'), 'utf8');
  assert.equal(ctxText.includes('runTransaction(db,'), false);
  assert.equal(ctxText.includes('writeAtomic'), false);
  assert.ok(ctxText.includes("fetch('/api/knowledge-base'"));
});

// ---------- IND-4A-03: Draft JSON Validator Completeness ----------

await test('S4A1-03: Governance Console draft validator validates EligibilityRule bilingual fields', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'src/components/AdminCollectionEditors.tsx')), false);
  const adminPage = fs.readFileSync(path.join(ROOT, 'src/pages/AdminDashboardPage.tsx'), 'utf8');
  assert.ok(adminPage.includes('validateEligibilityRule'));
  assert.ok(adminPage.includes('applies_to_bn'));
  assert.ok(adminPage.includes('recommended_next_action_en'));

  const res = validateEligibilityRule(VALID_RULE, VALID_RULE.id);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.applies_to_bn, VALID_RULE.applies_to_bn);
    assert.equal(res.value.applies_to_en, VALID_RULE.applies_to_en);
    assert.equal(res.value.recommended_next_action_bn, VALID_RULE.recommended_next_action_bn);
    assert.equal(res.value.recommended_next_action_en, VALID_RULE.recommended_next_action_en);
    assert.deepEqual(res.value.required_document_ids, ['doc-nid']);
  }
});

// ---------- IND-4A-06: 3-Way Schema Parity ----------

await test('S4A1-06: Repository validator schema allowlists & runtime checks (Firebase blueprint/rules removed)', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'firebase-blueprint.json')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'firestore.rules')), false);
  assert.deepEqual(
    FEE_ALLOWED_KEYS,
    new Set(['status', 'summary_bn', 'summary_en', 'details_bn', 'details_en', 'source_id'])
  );
  assert.deepEqual(
    PROCESSING_TIME_ALLOWED_KEYS,
    new Set(['status', 'summary_bn', 'summary_en'])
  );
  assert.equal(KNOWLEDGE_COLLECTION_ALLOWED_KEYS.government_services.size, 25);

  // Validator runtime enforcement
  assert.equal(validateEligibilityRule({ ...VALID_RULE, priority: 10.5 }).ok, false);
  assert.equal(validateEligibilityRule({ ...VALID_RULE, priority: 10 }).ok, true);
  assert.equal(validateOfficialSource({ ...VALID_SOURCE, last_verified: 'not-a-date' }).ok, false);
  assert.equal(validateOfficialSource({ ...VALID_SOURCE, last_verified: '2026-02-30' }).ok, false);
  assert.equal(validateGovernmentService({ ...VALID_SERVICE, updated_at: '2026-13-01' }).ok, false);
  assert.equal(
    validateGovernmentService({
      ...VALID_SERVICE,
      fees: { ...VALID_SERVICE.fees, extra_key: 'bad' },
    }).ok,
    false
  );
  assert.equal(
    validateGovernmentService({
      ...VALID_SERVICE,
      processing_time: { ...VALID_SERVICE.processing_time, extra_key: 'bad' },
    }).ok,
    false
  );
  const twentyOneConds = Object.fromEntries(
    Array.from({ length: 21 }, (_, i) => [`cond_${i}`, true])
  );
  assert.equal(validateEligibilityRule({ ...VALID_RULE, conditions: twentyOneConds }).ok, false);
  assert.equal(
    validateEligibilityRule({ ...VALID_RULE, conditions: { 'bad key!': true } }).ok,
    false
  );
  assert.equal(
    validateEligibilityRule({ ...VALID_RULE, conditions: { note: 'a'.repeat(201) } }).ok,
    false
  );
});

// ---------- IND-4A-08: OTP/PIN & Soft-Hyphen Adversarial Cases ----------

await test('S4A1-08A: All 12 previously missed OTP/PIN/soft-hyphen cases are masked (synthetic only)', () => {
  const adversarial = [
    ['My OTP number was 482910', '482910'],
    ['The OTP I received is 654321', '654321'],
    ['The OTP I got is 654321', '654321'],
    ['The OTP I received was 654321', '654321'],
    ['পিন নাম্বার হলো ১২৩৪', '১২৩৪'],
    ['ওটিপি নাম্বার ৪৮২৯১০', '৪৮২৯১০'],
    ['My secret code is 739104', '739104'],
    ['My 2fa code is 918273', '918273'],
    ['2FA 918273 failed', '918273'],
    ['passcode: 4829', '4829'],
    ['পাসকোড হলো ৪৮২৯', '৪৮২৯'],
    ['My OTP is 482\u00AD910', '482\u00AD910'],
    ['My O\u00ADTP was 551122', '551122'],
  ];

  for (const [input, secret] of adversarial) {
    const res = protectUserTextSafe(input);
    assert.equal(res.blocked, false);
    assert.equal(res.redacted, true, `detectAndRedactPii failed to redact: ${input}`);
    assert.equal(res.sanitizedText.includes(secret), false, `Secret leaked in PII guard: ${input}`);
    assert.ok(res.sanitizedText.includes('[OTP_REDACTED]'), `Missing [OTP_REDACTED] for: ${input}`);

    const errRes = sanitizeErrorMessage(`Failed: ${input}`);
    assert.equal(errRes.includes(secret), false, `Secret leaked in sanitizeErrorMessage: ${input}`);
    assert.ok(errRes.includes('[OTP_REDACTED]'), `Missing [OTP_REDACTED] in error sanitizer: ${input}`);
  }
});

await test('S4A1-08B: Benign civic queries, helplines, challan codes, fees, dates, and HTTP errors are preserved', () => {
  const benign = [
    'code is 2026',
    'কোড হলো 2026',
    'কোড হলো ২০২৬',
    'Call helpline 105 or 333 or 999 for help.',
    'Passport fee is 3450 taka on 2026-12-26.',
    'Use treasury challan 1-7301-0001-2681 at the bank.',
    'HTTP 503 Service Unavailable',
    'Failed at 2026-12-26 13:15:46 UTC',
  ];

  for (const text of benign) {
    const pii = detectAndRedactPii(text);
    assert.equal(pii.redacted, false, `False positive in PII guard for: ${text} -> ${pii.sanitizedText}`);
    assert.equal(pii.sanitizedText, text);

    const err = sanitizeErrorMessage(text);
    assert.equal(err, text, `False positive in sanitizeErrorMessage for: ${text} -> ${err}`);
  }
});

console.log(`\nStage 4A.1 remediation tests: ${passed}/${passed} passed, 0 failed.`);
