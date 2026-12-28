import type {
  EligibilityRule,
  GovernmentService,
  ServiceFAQ,
  VerificationStatus,
} from './types.ts';
import {
  checkCrossHostRedirectParam,
  getQuarantineReason,
  hasNonAsciiOrPunycode,
  isApprovedGovBdHostname,
} from './urlAllowlist.ts';
import { sanitizeErrorMessage, validateAndNormalizeUrl } from './urlValidation.ts';

export interface AdminUrlValidationResult {
  ok: boolean;
  normalizedUrl?: string;
  hostname?: string;
  quarantineReason?: string | null;
  reason_bn?: string;
  reason_en?: string;
}

/**
 * Shared HTTPS + Unicode/punycode + quarantine validator for Admin editors.
 *
 * `allowQuarantinedForDowngrade` should be true ONLY when an existing record
 * already uses that quarantined host and the Admin is downgrading status to
 * `pending` or `outdated`. New records, changed URLs, and `verified` status
 * always block quarantined hosts.
 */
export function validateAdminOfficialUrl(
  rawUrl: string,
  options?: {
    status?: VerificationStatus;
    allowQuarantinedForDowngrade?: boolean;
  }
): AdminUrlValidationResult {
  const urlCheck = validateAndNormalizeUrl(rawUrl, {
    allowHttp: false,
    maxLength: 500,
    rejectNonDefaultPort: true,
  });
  if (!urlCheck.ok) {
    return {
      ok: false,
      reason_bn: `সঠিক HTTPS অফিসিয়াল লিংক দিন (${urlCheck.reason})।`,
      reason_en: `Please provide a valid HTTPS official URL (${urlCheck.reason}).`,
    };
  }

  if (hasNonAsciiOrPunycode(urlCheck.hostname)) {
    return {
      ok: false,
      reason_bn: 'অফিসিয়াল লিংকে Unicode বা punycode ডোমেইন অনুমোদিত নয়।',
      reason_en: 'Unicode or punycode hostnames are not allowed for official government URLs.',
    };
  }

  if (!isApprovedGovBdHostname(urlCheck.hostname)) {
    return {
      ok: false,
      reason_bn: 'অফিসিয়াল লিংক অবশ্যই বৈধ বাংলাদেশ সরকারি (.gov.bd) ডোমেইন হতে হবে।',
      reason_en: 'Official government URLs must use an approved Bangladesh .gov.bd domain.',
    };
  }

  try {
    const parsed = new URL(urlCheck.url);
    const redirectErr = checkCrossHostRedirectParam(parsed);
    if (redirectErr) {
      return {
        ok: false,
        reason_bn: `অফিসিয়াল লিংকে অনিরাপদ রিডাইরেক্ট প্যারামিটার রয়েছে (${redirectErr})।`,
        reason_en: `Official URL contains an unsafe redirect parameter (${redirectErr}).`,
      };
    }
  } catch {
    return {
      ok: false,
      reason_bn: 'অফিসিয়াল লিংকটি সঠিকভাবে পার্স করা যায়নি।',
      reason_en: 'Official URL could not be parsed.',
    };
  }

  const quarantineReason = getQuarantineReason(urlCheck.hostname);
  const canDowngrade =
    options?.allowQuarantinedForDowngrade === true &&
    options.status !== undefined &&
    options.status !== 'verified';

  if (quarantineReason && !canDowngrade) {
    return {
      ok: false,
      quarantineReason,
      reason_bn: `এই ডোমেইনটি বর্তমানে নিরাপত্তার কারণে কোয়ারেন্টাইনে রয়েছে: ${quarantineReason}`,
      reason_en: `This domain is currently quarantined and cannot be published: ${quarantineReason}`,
    };
  }

  return {
    ok: true,
    normalizedUrl: urlCheck.url,
    hostname: urlCheck.hostname,
    quarantineReason,
  };
}

export class DuplicateIdError extends Error {
  readonly code = 'DUPLICATE_ID';
  readonly collectionName: string;
  readonly docId: string;

  constructor(collectionName: string, docId: string) {
    super(`DUPLICATE_ID: A record with ID "${docId}" already exists in ${collectionName}.`);
    this.name = 'DuplicateIdError';
    this.collectionName = collectionName;
    this.docId = docId;
  }
}

export function isDuplicateIdError(err: unknown): boolean {
  if (err instanceof DuplicateIdError) return true;
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code;
    if (code === 'DUPLICATE_ID' || code === 'already-exists' || code === 'ALREADY_EXISTS') {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.includes('DUPLICATE_ID:') || msg.includes('ALREADY_EXISTS');
}

export interface AtomicDocTransactionAdapter<T> {
  getExists: (collectionName: string, docId: string) => Promise<boolean>;
  set: (collectionName: string, docId: string, data: T) => void;
}

/**
 * Enforces race-safe create-only vs update-existing semantics inside an atomic transaction.
 * Prevents silent overwrites when creating a record with an already-existing document ID.
 */
export async function executeAtomicKnowledgeSave<T>(
  tx: AtomicDocTransactionAdapter<T>,
  collectionName: string,
  docId: string,
  data: T,
  isNew: boolean
): Promise<void> {
  const exists = await tx.getExists(collectionName, docId);
  if (isNew && exists) {
    throw new DuplicateIdError(collectionName, docId);
  }
  if (!isNew && !exists) {
    throw new Error(`DOCUMENT_NOT_FOUND: Cannot update missing record "${docId}" in ${collectionName}.`);
  }
  tx.set(collectionName, docId, data);
}

/** Returns a safe, user-facing bilingual error string for Admin save operations. */
export function formatSaveErrorBilingual(
  err: unknown,
  t: (bn: string, en: string) => string
): string {
  if (isDuplicateIdError(err)) {
    const docId = err instanceof DuplicateIdError ? err.docId : '';
    return t(
      docId
        ? `এই ID ("${docId}") ইতিমধ্যে ব্যবহৃত হয়েছে। অনুগ্রহ করে ভিন্ন একটি ID দিন।`
        : 'এই ID ইতিমধ্যে ব্যবহৃত হয়েছে। অনুগ্রহ করে ভিন্ন একটি ID দিন।',
      docId
        ? `A record with ID "${docId}" already exists. Please choose a unique ID.`
        : 'A record with this ID already exists. Please choose a unique ID.'
    );
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('DOCUMENT_NOT_FOUND:')) {
    return t(
      'রেকর্ডটি আর বিদ্যমান নেই (সম্ভবত মুছে ফেলা হয়েছে)। তালিকা রিফ্রেশ করুন।',
      'This record no longer exists (it may have been deleted). Please refresh.'
    );
  }
  return sanitizeErrorMessage(err) || t('সংরক্ষণ ব্যর্থ হয়েছে।', 'Save failed.');
}

export interface ReferenceCheckResult {
  blocked: boolean;
  references: Array<{ collection: string; id: string }>;
}

/** Finds services and eligibility rules that still reference a Document ID. */
export function getDocumentDependents(
  docId: string,
  services: ReadonlyArray<GovernmentService>,
  rules: ReadonlyArray<EligibilityRule>
): ReferenceCheckResult {
  const references: Array<{ collection: string; id: string }> = [];
  for (const svc of services) {
    if (svc.required_document_ids.includes(docId)) {
      references.push({ collection: 'government_services', id: svc.id });
    }
  }
  for (const rule of rules) {
    if (rule.required_document_ids.includes(docId)) {
      references.push({ collection: 'eligibility_rules', id: rule.id });
    }
  }
  return { blocked: references.length > 0, references };
}

/** Finds services that still reference a Government Office ID. */
export function getOfficeDependents(
  officeId: string,
  services: ReadonlyArray<GovernmentService>
): ReferenceCheckResult {
  const references: Array<{ collection: string; id: string }> = [];
  for (const svc of services) {
    if (svc.office_id === officeId) {
      references.push({ collection: 'government_services', id: svc.id });
    }
  }
  return { blocked: references.length > 0, references };
}

/** Finds services, eligibility rules, and FAQs that still reference an Official Source ID. */
export function getSourceDependents(
  sourceId: string,
  services: ReadonlyArray<GovernmentService>,
  rules: ReadonlyArray<EligibilityRule>,
  faqs: ReadonlyArray<ServiceFAQ>
): ReferenceCheckResult {
  const references: Array<{ collection: string; id: string }> = [];
  for (const svc of services) {
    if (svc.source_ids.includes(sourceId) || svc.fees.source_id === sourceId) {
      references.push({ collection: 'government_services', id: svc.id });
    }
  }
  for (const rule of rules) {
    if (rule.source_id === sourceId) {
      references.push({ collection: 'eligibility_rules', id: rule.id });
    }
  }
  for (const faq of faqs) {
    if (faq.source_id === sourceId) {
      references.push({ collection: 'faqs', id: faq.id });
    }
  }
  return { blocked: references.length > 0, references };
}

/** Parses a comma-separated list of IDs into a deduplicated trimmed string array. */
export function parseIdListInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * Parses key=value lines for EligibilityRule.conditions (string or boolean values only).
 * Rejects malformed lines explicitly rather than silently dropping conditions.
 */
export function parseRuleConditionsInput(
  raw: string
): { ok: true; value: Record<string, string | boolean> } | { ok: false; reason: string } {
  const out: Record<string, string | boolean> = {};
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) {
      return {
        ok: false,
        reason: `Line ${i + 1} must use key=value format`,
      };
    }
    const key = line.slice(0, eqIdx).trim();
    const valRaw = line.slice(eqIdx + 1).trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(key)) {
      return {
        ok: false,
        reason: `Line ${i + 1} has invalid condition key "${key}"`,
      };
    }
    if (valRaw === 'true') {
      out[key] = true;
    } else if (valRaw === 'false') {
      out[key] = false;
    } else {
      out[key] = valRaw;
    }
  }
  return { ok: true, value: out };
}

export function formatRuleConditionsInput(conditions: Record<string, string | boolean>): string {
  return Object.entries(conditions)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join('\n');
}
