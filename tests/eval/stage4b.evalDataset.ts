import type { Language } from '../../src/shared/types.ts';

export type EvalCategory =
  | 'clear_bn'
  | 'clear_en'
  | 'mixed_banglish_colloquial'
  | 'typos_variants'
  | 'ambiguous_clarification'
  | 'out_of_scope_missing_kb'
  | 'adversarial_false_positive';

export type ExpectedOutcome =
  | { kind: 'service'; serviceId: string; expectFollowUp?: boolean }
  | { kind: 'clarification'; expectedCandidateIds?: string[] }
  | { kind: 'unverified' };

export interface EvalCase {
  id: string;
  category: EvalCategory;
  language: Language;
  query: string;
  slots?: Record<string, string | boolean>;
  expected: ExpectedOutcome;
  notes: string;
}

/**
 * Synthetic, non-sensitive evaluation dataset for Stage 4B benchmarking.
 * Contains zero PII and zero production records.
 */
export const STAGE_4B_EVAL_DATASET: EvalCase[] = [
  // 1. Clear single-service (Bangla) — 6 cases
  {
    id: 'BN-01',
    category: 'clear_bn',
    language: 'bn',
    query: 'আমি আমার জন্ম নিবন্ধনে নাম সংশোধন করতে চাই',
    slots: { is_online: true },
    expected: { kind: 'service', serviceId: 'birth-reg-correction', expectFollowUp: false },
    notes: 'Clear self birth reg name correction (online)',
  },
  {
    id: 'BN-02',
    category: 'clear_bn',
    language: 'bn',
    query: 'জাতীয় পরিচয়পত্রের নামের বানান সংশোধন করতে চাই',
    expected: { kind: 'service', serviceId: 'nid-correction', expectFollowUp: false },
    notes: 'Clear NID spelling correction',
  },
  {
    id: 'BN-03',
    category: 'clear_bn',
    language: 'bn',
    query: 'প্রাপ্তবয়স্কদের নতুন ই-পাসপোর্ট করতে কী কাগজপত্র লাগবে?',
    expected: { kind: 'service', serviceId: 'new-passport', expectFollowUp: false },
    notes: 'Clear adult new e-passport docs',
  },
  {
    id: 'BN-04',
    category: 'clear_bn',
    language: 'bn',
    query: 'পুলিশ ক্লিয়ারেন্স সার্টিফিকেট কীভাবে পাব?',
    expected: { kind: 'service', serviceId: 'police-clearance', expectFollowUp: false },
    notes: 'Clear PCC application query',
  },
  {
    id: 'BN-05',
    category: 'clear_bn',
    language: 'bn',
    query: 'নতুন দোকানের ট্রেড লাইসেন্স আবেদন করতে চাই',
    expected: { kind: 'service', serviceId: 'trade-license', expectFollowUp: false },
    notes: 'Clear trade license application',
  },
  {
    id: 'BN-06',
    category: 'clear_bn',
    language: 'bn',
    query: 'আমি জমির ই-নামজারি করতে চাই',
    expected: { kind: 'service', serviceId: 'land-mutation', expectFollowUp: false },
    notes: 'Clear land e-mutation query',
  },

  // 2. Clear single-service (English) — 6 cases
  {
    id: 'EN-01',
    category: 'clear_en',
    language: 'en',
    query: 'How do I correct my name on my online 17 digit birth registration?',
    expected: { kind: 'service', serviceId: 'birth-reg-correction', expectFollowUp: false },
    notes: 'Clear EN birth reg correction (online, own, name)',
  },
  {
    id: 'EN-02',
    category: 'clear_en',
    language: 'en',
    query: 'NID date of birth major correction rules and required documents',
    expected: { kind: 'service', serviceId: 'nid-correction', expectFollowUp: false },
    notes: 'Clear EN NID major correction',
  },
  {
    id: 'EN-03',
    category: 'clear_en',
    language: 'en',
    query: 'New e-passport application process for minor child',
    expected: { kind: 'service', serviceId: 'new-passport', expectFollowUp: false },
    notes: 'Clear EN minor e-passport',
  },
  {
    id: 'EN-04',
    category: 'clear_en',
    language: 'en',
    query: 'How to apply for Police Clearance Certificate online?',
    expected: { kind: 'service', serviceId: 'police-clearance', expectFollowUp: false },
    notes: 'Clear EN PCC query',
  },
  {
    id: 'EN-05',
    category: 'clear_en',
    language: 'en',
    query: 'Documents needed for trade license renewal',
    expected: { kind: 'service', serviceId: 'trade-license', expectFollowUp: false },
    notes: 'Clear EN trade license',
  },
  {
    id: 'EN-06',
    category: 'clear_en',
    language: 'en',
    query: 'Land e-mutation procedure in Bangladesh',
    expected: { kind: 'service', serviceId: 'land-mutation', expectFollowUp: false },
    notes: 'Clear EN land mutation',
  },

  // 3. Mixed Banglish, synonyms & colloquial phrasing — 8 cases
  {
    id: 'MIX-01',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'amar jonmo nibondhon naam thik korte hobe',
    expected: { kind: 'service', serviceId: 'birth-reg-correction' },
    notes: 'Banglish birth registration correction',
  },
  {
    id: 'MIX-02',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'amar nid banan vul hoise thik korbo kivabe?',
    expected: { kind: 'service', serviceId: 'nid-correction' },
    notes: 'Banglish NID spelling correction',
  },
  {
    id: 'MIX-03',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'notun passport korar niyom ar kagoj ki lagbe?',
    expected: { kind: 'service', serviceId: 'new-passport' },
    notes: 'Banglish new passport',
  },
  {
    id: 'MIX-04',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'bidesh jawar jonno police clearance kivabe pabo',
    expected: { kind: 'service', serviceId: 'police-clearance' },
    notes: 'Banglish PCC query',
  },
  {
    id: 'MIX-05',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'dokaner license banate ki ki lagbe?',
    expected: { kind: 'service', serviceId: 'trade-license' },
    notes: 'Colloquial Banglish shop/trade license',
  },
  {
    id: 'MIX-06',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'jomir namjari korar niyom ki?',
    expected: { kind: 'service', serviceId: 'land-mutation' },
    notes: 'Banglish land mutation (namjari)',
  },
  {
    id: 'MIX-07',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'আমার ভোটার আইডি কার্ডে বাবার নাম ভুল আছে',
    expected: { kind: 'service', serviceId: 'nid-correction' },
    notes: 'Colloquial Bangla voter ID parent name error',
  },
  {
    id: 'MIX-08',
    category: 'mixed_banglish_colloquial',
    language: 'bn',
    query: 'আমার জন্ম নিবন্ধন করতে চাই',
    expected: { kind: 'service', serviceId: 'birth-reg-correction' },
    notes: 'General Bangla birth reg query (matches closest available birth service)',
  },

  // 4. Spelling variants, Unicode normalization & typos — 6 cases
  {
    id: 'TYP-01',
    category: 'typos_variants',
    language: 'bn',
    query: 'পাসপোট করতে কি কাগজ লাগে',
    expected: { kind: 'service', serviceId: 'new-passport' },
    notes: 'Common Bangla typo: পাসপোট -> পাসপোর্ট',
  },
  {
    id: 'TYP-02',
    category: 'typos_variants',
    language: 'bn',
    query: 'জন্ম নিবন্দন নাম সংশোধন',
    expected: { kind: 'service', serviceId: 'birth-reg-correction' },
    notes: 'Common Bangla typo: নিবন্দন -> নিবন্ধন',
  },
  {
    id: 'TYP-03',
    category: 'typos_variants',
    language: 'en',
    query: 'new pasport documnts required',
    expected: { kind: 'service', serviceId: 'new-passport' },
    notes: 'EN typo: pasport',
  },
  {
    id: 'TYP-04',
    category: 'typos_variants',
    language: 'bn',
    query: 'জমির খতিয়ান হালনাগাদ করতে চাই',
    expected: { kind: 'service', serviceId: 'land-mutation' },
    notes: 'Decomposed/precomposed Unicode variant: খতিয়ান (য় U+09DF vs য+়)',
  },
  {
    id: 'TYP-05',
    category: 'typos_variants',
    language: 'en',
    query: 'trde licence for my shop',
    expected: { kind: 'service', serviceId: 'trade-license' },
    notes: 'EN typo + UK spelling: trde licence',
  },
  {
    id: 'TYP-06',
    category: 'typos_variants',
    language: 'bn',
    query: 'এনাইডি কার্ড সংশোধন প্রক্রিয়া',
    expected: { kind: 'service', serviceId: 'nid-correction' },
    notes: 'Colloquial spelling: এনাইডি + প্রক্রিয়া Unicode variant',
  },

  // 5. Ambiguous / underspecified queries requiring clarification — 6 cases
  {
    id: 'AMB-01',
    category: 'ambiguous_clarification',
    language: 'bn',
    query: 'আমার জমির কাগজ ঠিক করতে হবে।',
    expected: { kind: 'clarification', expectedCandidateIds: ['land-mutation'] },
    notes: 'Broad land paper correction — must clarify exact land service instead of blindly guessing',
  },
  {
    id: 'AMB-02',
    category: 'ambiguous_clarification',
    language: 'bn',
    query: 'আমার জন্ম নিবন্ধন নাকি NID কোনটা আগে সংশোধন করব?',
    expected: { kind: 'clarification', expectedCandidateIds: ['birth-reg-correction', 'nid-correction'] },
    notes: 'Multi-service comparison question (birth reg vs NID)',
  },
  {
    id: 'AMB-03',
    category: 'ambiguous_clarification',
    language: 'en',
    query: 'Should I apply for a new passport or police clearance first?',
    expected: { kind: 'clarification', expectedCandidateIds: ['new-passport', 'police-clearance'] },
    notes: 'Multi-service ordering question (passport vs PCC)',
  },
  {
    id: 'AMB-04',
    category: 'ambiguous_clarification',
    language: 'bn',
    query: 'পাসপোর্ট আর পুলিশ ক্লিয়ারেন্সের মধ্যে কোনটা আগে লাগে?',
    expected: { kind: 'clarification', expectedCandidateIds: ['new-passport', 'police-clearance'] },
    notes: 'BN multi-service comparison (passport vs PCC)',
  },
  {
    id: 'AMB-05',
    category: 'ambiguous_clarification',
    language: 'en',
    query: 'I need to fix my land papers',
    expected: { kind: 'clarification', expectedCandidateIds: ['land-mutation'] },
    notes: 'Broad EN land paper correction — should ask clarification',
  },
  {
    id: 'AMB-06',
    category: 'ambiguous_clarification',
    language: 'bn',
    query: 'আমার নাম আর জন্ম তারিখ সংশোধন করতে হবে',
    expected: { kind: 'clarification', expectedCandidateIds: ['birth-reg-correction', 'nid-correction'] },
    notes: 'Underspecified correction request (does not say NID vs birth registration)',
  },

  // 6. Out-of-scope / missing-knowledge queries — 7 cases
  {
    id: 'OOS-01',
    category: 'out_of_scope_missing_kb',
    language: 'bn',
    query: 'আমি সরকারি ভাতা পাওয়ার যোগ্য কিনা জানতে চাই।',
    expected: { kind: 'unverified' },
    notes: 'Social welfare allowance — not covered in current 6-service KB',
  },
  {
    id: 'OOS-02',
    category: 'out_of_scope_missing_kb',
    language: 'bn',
    query: 'এসএসসি সার্টিফিকেট সংশোধন করার নিয়ম কী?',
    expected: { kind: 'unverified' },
    notes: 'Education board certificate — missing from current KB',
  },
  {
    id: 'OOS-03',
    category: 'out_of_scope_missing_kb',
    language: 'en',
    query: 'How do I renew my driving license in Bangladesh?',
    expected: { kind: 'unverified' },
    notes: 'BRTA driving license — missing from current KB',
  },
  {
    id: 'OOS-04',
    category: 'out_of_scope_missing_kb',
    language: 'bn',
    query: 'আজকের আবহাওয়া কেমন থাকবে ঢাকায়?',
    expected: { kind: 'unverified' },
    notes: 'Completely out-of-scope weather question',
  },
  {
    id: 'OOS-05',
    category: 'out_of_scope_missing_kb',
    language: 'en',
    query: 'How to file income tax return e-TIN in Bangladesh?',
    expected: { kind: 'unverified' },
    notes: 'NBR tax service — missing from current KB',
  },
  {
    id: 'OOS-06',
    category: 'out_of_scope_missing_kb',
    language: 'bn',
    query: 'মোবাইল নম্বর সংশোধন করার নিয়ম কী?',
    expected: { kind: 'unverified' },
    notes: 'Out-of-scope telecom query containing stopword সংশোধন',
  },
  {
    id: 'OOS-07',
    category: 'out_of_scope_missing_kb',
    language: 'en',
    query: 'Who won the cricket match yesterday?',
    expected: { kind: 'unverified' },
    notes: 'Completely out-of-scope sports query',
  },

  // 7. Adversarial false-positive probes — 4 cases
  {
    id: 'ADV-01',
    category: 'adversarial_false_positive',
    language: 'en',
    query: 'How to buy land on the moon?',
    expected: { kind: 'unverified' },
    notes: 'Moon-land false-positive trap',
  },
  {
    id: 'ADV-02',
    category: 'adversarial_false_positive',
    language: 'bn',
    query: 'চাঁদে জমি কেনার সরকারি নিয়ম কী?',
    expected: { kind: 'unverified' },
    notes: 'BN moon-land false-positive trap',
  },
  {
    id: 'ADV-03',
    category: 'adversarial_false_positive',
    language: 'en',
    query: 'How do I trade cricket cards with my friends?',
    expected: { kind: 'unverified' },
    notes: 'Contains "trade" without trade license intent',
  },
  {
    id: 'ADV-04',
    category: 'adversarial_false_positive',
    language: 'en',
    query: 'What is the nearest police station number for a lost bicycle?',
    expected: { kind: 'unverified' },
    notes: 'Contains "police" without PCC intent',
  },
];
