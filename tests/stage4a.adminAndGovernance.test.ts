import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatRuleConditionsInput,
  getDocumentDependents,
  getOfficeDependents,
  getSourceDependents,
  parseIdListInput,
  parseRuleConditionsInput,
  validateAdminOfficialUrl,
} from '../src/shared/adminGovernance.ts';
import {
  KNOWLEDGE_COLLECTION_ALLOWED_KEYS,
  type KnowledgeCollectionName,
  validateApplicationStep,
  validateDocumentItem,
  validateEligibilityRule,
  validateGovernmentOffice,
  validateOfficialSource,
  validateStrictWriteKeys,
} from '../src/shared/knowledgeValidators.ts';
import { protectUserTextSafe } from '../src/shared/piiGuard.ts';
import type {
  EligibilityRule,
  GovernmentService,
  ServiceFAQ,
} from '../src/shared/types.ts';
import { sanitizeErrorMessage } from '../src/shared/urlValidation.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

const ROOT = process.cwd();

function makeService(overrides: Partial<GovernmentService> = {}): GovernmentService {
  return {
    id: 'svc_nid_new',
    name_bn: 'নতুন এনআইডি নিবন্ধন',
    name_en: 'New NID Registration',
    short_title_bn: 'এনআইডি নিবন্ধন',
    short_title_en: 'NID Registration',
    category: 'identity',
    description_bn: 'বাংলাদেশের নাগরিকদের জন্য জাতীয় পরিচয়পত্র নিবন্ধন।',
    description_en: 'National ID registration for Bangladeshi citizens.',
    keywords: ['nid'],
    application_method: 'online',
    office_id: 'off_ec',
    official_url: 'https://services.nidw.gov.bd/',
    source_ids: ['src_nidw'],
    required_document_ids: ['doc_brc'],
    eligibility_summary_bn: ['১৮ বছর বা তার বেশি'],
    eligibility_summary_en: ['Age 18 or older'],
    fees: {
      status: 'verified',
      summary_bn: 'বিনামূল্যে',
      summary_en: 'Free',
      source_id: 'src_nidw',
    },
    processing_time: {
      status: 'pending',
      summary_bn: 'পর্যালোচনাধীন',
      summary_en: 'Under review',
    },
    last_verified: '2026-12-26',
    verification_status: 'verified',
    related_service_ids: [],
    popular: true,
    updated_at: '2026-12-26',
    ...overrides,
  };
}

function makeRule(overrides: Partial<EligibilityRule> = {}): EligibilityRule {
  return {
    id: 'rule_nid_age',
    service_id: 'svc_nid_new',
    code: 'NID_AGE_18',
    title_bn: 'ন্যূনতম বয়স ১৮ বছর',
    title_en: 'Minimum age 18',
    condition_expression: 'age >= 18',
    conditions: { minAge: '18', resident: true },
    outcome_bn: 'নতুন এনআইডির জন্য আবেদনযোগ্য।',
    outcome_en: 'Eligible to apply for a new NID.',
    applies_to_bn: 'বাংলাদেশের নাগরিক',
    applies_to_en: 'Bangladeshi citizens',
    required_document_ids: ['doc_brc'],
    recommended_next_action_bn: 'অনলাইন পোর্টালে আবেদন করুন।',
    recommended_next_action_en: 'Apply on the official portal.',
    priority: 10,
    source_id: 'src_nidw',
    ...overrides,
  };
}

function makeFaq(overrides: Partial<ServiceFAQ> = {}): ServiceFAQ {
  return {
    id: 'faq_nid_1',
    service_id: 'svc_nid_new',
    question_bn: 'অনলাইনে আবেদন করা যায় কি?',
    question_en: 'Can I apply online?',
    answer_bn: 'হ্যাঁ, অফিসিয়াল পোর্টাল থেকে আবেদন করা যায়।',
    answer_en: 'Yes, via the official portal.',
    source_id: 'src_nidw',
    ...overrides,
  };
}

await test('S4A-VAL-01: Validates all 5 newly editable collections and enforces strict write keys', () => {
  // DocumentItem
  const validDoc = {
    id: 'doc_brc',
    name_bn: 'জন্ম নিবন্ধন সনদ',
    name_en: 'Birth Registration Certificate',
    description_bn: '১৭ ডিজিটের অনলাইন জন্ম নিবন্ধন সনদ।',
    description_en: '17-digit online birth registration certificate.',
    mandatory: true,
    notes_bn: 'মূল কপি সাথে রাখুন।',
    notes_en: 'Bring original copy.',
  };
  assert.equal(validateDocumentItem(validDoc, 'doc_brc').ok, true);
  assert.equal(validateStrictWriteKeys('documents', validDoc).ok, true);
  assert.equal(validateDocumentItem(validDoc, 'other_id').ok, false);
  assert.equal(
    validateStrictWriteKeys('documents', { ...validDoc, __shadow: 'inject' }).ok,
    false
  );

  // GovernmentOffice
  const validOffice = {
    id: 'off_ec',
    name_bn: 'বাংলাদেশ নির্বাচন কমিশন',
    name_en: 'Bangladesh Election Commission',
    jurisdiction_bn: 'জাতীয় পর্যায়',
    jurisdiction_en: 'National',
    website_url: 'https://services.nidw.gov.bd/',
    helpline: '105',
  };
  assert.equal(validateGovernmentOffice(validOffice, 'off_ec').ok, true);
  assert.equal(validateStrictWriteKeys('government_offices', validOffice).ok, true);
  assert.equal(
    validateGovernmentOffice({ ...validOffice, website_url: 'http://insecure.gov.bd/' }, 'off_ec')
      .ok,
    false
  );

  // OfficialSource
  const validSource = {
    id: 'src_nidw',
    title_bn: 'এনআইডি পোর্টাল',
    title_en: 'NID Portal',
    authority_bn: 'নির্বাচন কমিশন',
    authority_en: 'Election Commission',
    url: 'https://services.nidw.gov.bd/',
    last_verified: '2026-12-26',
    status: 'verified',
  };
  assert.equal(validateOfficialSource(validSource, 'src_nidw').ok, true);
  assert.equal(validateStrictWriteKeys('official_sources', validSource).ok, true);
  assert.equal(
    validateOfficialSource({ ...validSource, url: 'javascript:alert(1)' }, 'src_nidw').ok,
    false
  );

  // EligibilityRule
  const validRule = makeRule();
  assert.equal(validateEligibilityRule(validRule, validRule.id).ok, true);
  assert.equal(validateStrictWriteKeys('eligibility_rules', validRule).ok, true);
  assert.equal(
    validateEligibilityRule({ ...validRule, priority: 1001 }, validRule.id).ok,
    false
  );
  assert.equal(
    validateEligibilityRule({ ...validRule, priority: -1 }, validRule.id).ok,
    false
  );
  assert.equal(
    validateStrictWriteKeys('eligibility_rules', { ...validRule, unexpected: true }).ok,
    false
  );

  // ApplicationStep
  const validStep = {
    id: 'step_nid_1',
    service_id: 'svc_nid_new',
    step_number: 1,
    title_bn: 'অনলাইন ফর্ম পূরণ করুন',
    title_en: 'Fill online form',
    description_bn: 'অফিসিয়াল ওয়েবসাইটে গিয়ে তথ্য দিন।',
    description_en: 'Visit the official portal and submit details.',
    channel: 'online',
    optional_url: 'https://services.nidw.gov.bd/',
  };
  assert.equal(validateApplicationStep(validStep, validStep.id).ok, true);
  assert.equal(validateStrictWriteKeys('application_steps', validStep).ok, true);
  assert.equal(
    validateApplicationStep({ ...validStep, step_number: 0 }, validStep.id).ok,
    false
  );
  assert.equal(
    validateApplicationStep({ ...validStep, step_number: 51 }, validStep.id).ok,
    false
  );
  assert.equal(
    validateApplicationStep({ ...validStep, optional_url: 'http://bad.gov.bd/' }, validStep.id).ok,
    false
  );
});

await test('S4A-GOV-01: Reference integrity guards block deleting referenced records', () => {
  const svc = makeService();
  const rule = makeRule();
  const faq = makeFaq();

  const docUsed = getDocumentDependents('doc_brc', [svc], [rule]);
  assert.equal(docUsed.blocked, true);
  assert.equal(docUsed.references.length, 2);
  assert.equal(getDocumentDependents('doc_unused', [svc], [rule]).blocked, false);

  const officeUsed = getOfficeDependents('off_ec', [svc]);
  assert.equal(officeUsed.blocked, true);
  assert.deepEqual(officeUsed.references, [{ collection: 'government_services', id: 'svc_nid_new' }]);
  assert.equal(getOfficeDependents('off_unused', [svc]).blocked, false);

  const srcUsed = getSourceDependents('src_nidw', [svc], [rule], [faq]);
  assert.equal(srcUsed.blocked, true);
  assert.equal(srcUsed.references.length, 3);
  assert.equal(getSourceDependents('src_unused', [svc], [rule], [faq]).blocked, false);

  // Also catches fees.source_id even when not listed in source_ids
  const svcFeeOnly = makeService({ source_ids: ['src_other'], fees: { ...svc.fees, source_id: 'src_fee_only' } });
  const feeRef = getSourceDependents('src_fee_only', [svcFeeOnly], [], []);
  assert.equal(feeRef.blocked, true);
});

await test('S4A-GOV-02: validateAdminOfficialUrl enforces HTTPS, ASCII/no-punycode, and quarantine rules', () => {
  const valid = validateAdminOfficialUrl('https://services.nidw.gov.bd/', { status: 'verified' });
  assert.equal(valid.ok, true);
  assert.equal(valid.hostname, 'services.nidw.gov.bd');

  assert.equal(validateAdminOfficialUrl('http://services.nidw.gov.bd/').ok, false);
  assert.equal(validateAdminOfficialUrl('https://xn--epassprt-abc.gov.bd/').ok, false);
  assert.equal(validateAdminOfficialUrl('https://epasspоrt.gov.bd/').ok, false); // Cyrillic 'о'

  // Quarantined domain (etradelicense.gov.bd) blocked for new/verified edits
  const qVerified = validateAdminOfficialUrl('https://etradelicense.gov.bd/', {
    status: 'verified',
  });
  assert.equal(qVerified.ok, false);
  assert.ok(qVerified.quarantineReason);

  const qNew = validateAdminOfficialUrl('https://etradelicense.gov.bd/', {
    status: 'pending',
    allowQuarantinedForDowngrade: false,
  });
  assert.equal(qNew.ok, false);

  // Allowed ONLY for downgrading an existing quarantined record to pending/outdated
  const qDowngrade = validateAdminOfficialUrl('https://etradelicense.gov.bd/', {
    status: 'outdated',
    allowQuarantinedForDowngrade: true,
  });
  assert.equal(qDowngrade.ok, true);
  assert.ok(qDowngrade.quarantineReason);

  const qDowngradeVerified = validateAdminOfficialUrl('https://etradelicense.gov.bd/', {
    status: 'verified',
    allowQuarantinedForDowngrade: true,
  });
  assert.equal(qDowngradeVerified.ok, false);
});

await test('S4A-GOV-03: ID list and rule conditions parsers deduplicate cleanly and reject malformed lines', () => {
  assert.deepEqual(parseIdListInput('doc_a, doc_b , doc_a, , doc_c'), [
    'doc_a',
    'doc_b',
    'doc_c',
  ]);
  assert.deepEqual(parseIdListInput('   '), []);

  const parsed = parseRuleConditionsInput('minAge=18\nresident=true\nexempt=false\n\ncategory=adult');
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.value, {
      minAge: '18',
      resident: true,
      exempt: false,
      category: 'adult',
    });
    assert.equal(
      formatRuleConditionsInput(parsed.value),
      'minAge=18\nresident=true\nexempt=false\ncategory=adult'
    );
  }

  assert.equal(parseRuleConditionsInput('missing_equals').ok, false);
  assert.equal(parseRuleConditionsInput('bad key=value').ok, false);
  assert.equal(parseRuleConditionsInput('=emptykey').ok, false);
});

await test('AUD-3D-05: piiGuard redacts OTP/PIN number phrases while preserving calendar years', () => {
  const mustRedact = [
    'OTP number is 482910',
    'OTP no. 482910',
    'OTP no 482910',
    'OTP code is 2026',
    'PIN number is 1234',
    'আমার ওটিপি নম্বর ১২৩৪৫৬',
    'ওটিপি কোড ৪ ৮ ২ ৯ ১ ০',
  ];
  for (const sample of mustRedact) {
    const out = protectUserTextSafe(sample).sanitizedText;
    assert.ok(out.includes('[OTP_REDACTED]'), `Expected [OTP_REDACTED] for: ${sample} -> ${out}`);
    assert.ok(!/482910|1234|2026|১২৩৪৫৬|৪ ৮ ২ ৯ ১ ০/.test(out), `Secret leaked in: ${out}`);
  }

  const mustPreserve = ['code is 2026', 'কোড হলো 2026', 'কোড হলো ২০২৬'];
  for (const sample of mustPreserve) {
    const out = protectUserTextSafe(sample).sanitizedText;
    assert.ok(!out.includes('[OTP_REDACTED]'), `False positive redaction on: ${sample} -> ${out}`);
  }
});

await test('AUD-3D-05: sanitizeErrorMessage strips zero-width chars, redacts spaced OTPs & hyphenated IDs, preserves challan & HTTP errors', () => {
  const zwPhone = sanitizeErrorMessage('Zero-width phone 017\u200B12345678 failed');
  assert.ok(zwPhone.includes('[PHONE_REDACTED]'), `Expected [PHONE_REDACTED]: ${zwPhone}`);
  assert.ok(!zwPhone.includes('12345678'), `Phone leaked: ${zwPhone}`);

  const hyphenNid = sanitizeErrorMessage('Mixed NID 1234-5678-90123 rejected');
  assert.ok(hyphenNid.includes('[ID_REDACTED]'), `Expected [ID_REDACTED]: ${hyphenNid}`);
  assert.ok(!hyphenNid.includes('1234-5678-90123'), `NID leaked: ${hyphenNid}`);

  const mixedUnicodeNid = sanitizeErrorMessage('Mixed NID ১2৩4-৫6৭8-9০১২৩ rejected');
  assert.ok(
    mixedUnicodeNid.includes('[ID_REDACTED]'),
    `Expected [ID_REDACTED]: ${mixedUnicodeNid}`
  );

  const spacedOtp = sanitizeErrorMessage('Spaced OTP 4 8 2 1 9 0 failed');
  assert.ok(spacedOtp.includes('[OTP_REDACTED]'), `Expected [OTP_REDACTED]: ${spacedOtp}`);
  assert.ok(!spacedOtp.includes('4 8 2 1 9 0'), `OTP leaked: ${spacedOtp}`);

  const bnOtp = sanitizeErrorMessage('ওটিপি নম্বর ১২৩৪৫৬ অবৈধ');
  assert.ok(bnOtp.includes('[OTP_REDACTED]'), `Expected [OTP_REDACTED]: ${bnOtp}`);

  // Preserved diagnostics & official references
  assert.equal(
    sanitizeErrorMessage('HTTP 503 Service Unavailable'),
    'HTTP 503 Service Unavailable'
  );
  assert.equal(
    sanitizeErrorMessage('Treasury challan 1-7301-0001-2681 missing'),
    'Treasury challan 1-7301-0001-2681 missing'
  );
  assert.equal(
    sanitizeErrorMessage('Failed at 2026-12-26 13:15:46 UTC'),
    'Failed at 2026-12-26 13:15:46 UTC'
  );
});

await test('AUD-3D-06: Full 7/7 parity between repository JSON collections and KNOWLEDGE_COLLECTION_ALLOWED_KEYS', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'firebase-blueprint.json')), false);
  for (const collection of Object.keys(KNOWLEDGE_COLLECTION_ALLOWED_KEYS) as KnowledgeCollectionName[]) {
    const filePath = path.join(ROOT, 'src/data/knowledge-base', `${collection}.json`);
    assert.equal(fs.existsSync(filePath), true, `Missing repository JSON file: ${filePath}`);
    const records = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(records) && records.length > 0, `${collection}.json must be a non-empty array`);
    const allowed = KNOWLEDGE_COLLECTION_ALLOWED_KEYS[collection];
    for (const rec of records) {
      for (const k of Object.keys(rec)) {
        assert.ok(allowed.has(k), `Repository ${collection}.json has disallowed key "${k}"`);
      }
    }
  }
});

await test('S4A-UI-01 & AUD-3D-07: Read-only Governance Console and repository KnowledgeBaseContext are wired cleanly', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'src/components/AdminCollectionEditors.tsx')), false);
  const adminPage = fs.readFileSync(path.join(ROOT, 'src/pages/AdminDashboardPage.tsx'), 'utf8');
  assert.ok(adminPage.includes('getDocumentDependents'), 'AdminDashboardPage must show document dependents');
  assert.ok(adminPage.includes('getOfficeDependents'), 'AdminDashboardPage must show office dependents');
  assert.ok(adminPage.includes('getSourceDependents'), 'AdminDashboardPage must show source dependents');
  assert.ok(adminPage.includes('validateStrictWriteKeys'), 'AdminDashboardPage must include draft JSON validator');
  assert.equal(adminPage.includes('firebase/firestore'), false, 'AdminDashboardPage must not import Firebase');
  assert.equal(adminPage.includes('seedKnowledgeBase'), false, 'AdminDashboardPage must not include runtime seeding');

  const kbCtx = fs.readFileSync(path.join(ROOT, 'src/contexts/KnowledgeBaseContext.tsx'), 'utf8');
  assert.ok(kbCtx.includes("fetch('/api/knowledge-base'"), 'KnowledgeBaseContext must fetch from API');
  assert.equal(kbCtx.includes('firebase/firestore'), false, 'KnowledgeBaseContext must not import Firebase');
  assert.equal(kbCtx.includes('saveService'), false, 'KnowledgeBaseContext must not expose runtime writes');
});

console.log(`\nStage 4A tests passed: ${passed}/${passed}`);
