import type {
  ApplicationMethod,
  ApplicationStep,
  DocumentItem,
  EligibilityRule,
  GovernmentOffice,
  GovernmentService,
  OfficialSource,
  ProcessingTimeInfo,
  ServiceCategory,
  ServiceFAQ,
  ServiceFeeInfo,
  VerificationStatus,
} from './types.ts';
import {
  checkCrossHostRedirectParam,
  hasNonAsciiOrPunycode,
  isApprovedGovBdHostname,
  isQuarantinedHost,
} from './urlAllowlist.ts';
import { validateAndNormalizeUrl } from './urlValidation.ts';

export type KnowledgeCollectionName =
  | 'government_services'
  | 'documents'
  | 'government_offices'
  | 'official_sources'
  | 'eligibility_rules'
  | 'application_steps'
  | 'faqs';

export const KNOWLEDGE_COLLECTIONS: KnowledgeCollectionName[] = [
  'government_services',
  'documents',
  'government_offices',
  'official_sources',
  'eligibility_rules',
  'application_steps',
  'faqs',
];

export type KnowledgeDataSource =
  | 'repository'
  | 'repository_empty'
  | 'repository_invalid';

export interface InvalidRecordInfo {
  collection: KnowledgeCollectionName;
  docId: string;
  reason: string;
}

export interface KnowledgeBaseLoadMeta {
  dataSource: KnowledgeDataSource;
  fetchedAt: string;
  skippedInvalidCount: number;
  invalidDocuments: InvalidRecordInfo[];
  collectionCounts: Record<KnowledgeCollectionName, number>;
  warning?: string;
}

export interface KnowledgeBaseSnapshot {
  services: GovernmentService[];
  documents: DocumentItem[];
  offices: GovernmentOffice[];
  sources: OfficialSource[];
  rules: EligibilityRule[];
  steps: ApplicationStep[];
  faqs: ServiceFAQ[];
  meta: KnowledgeBaseLoadMeta;
}

export interface RawDocumentRecord {
  docId: string;
  data: unknown;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

const ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const VALID_STATUSES: ReadonlySet<string> = new Set<VerificationStatus>([
  'verified',
  'pending',
  'outdated',
]);

const VALID_FEE_TIME_STATUSES: ReadonlySet<string> = new Set<VerificationStatus | 'unknown'>([
  'verified',
  'pending',
  'outdated',
  'unknown',
]);

const VALID_CATEGORIES: ReadonlySet<string> = new Set<ServiceCategory>([
  'identity',
  'birth_civil',
  'passport_immigration',
  'education',
  'land',
  'business',
  'social_welfare',
  'police_security',
]);

const VALID_METHODS: ReadonlySet<string> = new Set<ApplicationMethod>([
  'online',
  'in_person',
  'hybrid',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_REGEX.test(value);
}

function isValidString(value: unknown, minLen: number, maxLen: number): value is string {
  return typeof value === 'string' && value.length >= minLen && value.length <= maxLen;
}

const ISO_DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const CONDITION_KEY_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export const FEE_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'status',
  'summary_bn',
  'summary_en',
  'details_bn',
  'details_en',
  'source_id',
]);

export const PROCESSING_TIME_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'status',
  'summary_bn',
  'summary_en',
]);

function validateSafeHttpsUrl(value: unknown): ValidationResult<string> {
  const res = validateAndNormalizeUrl(value, {
    allowHttp: false,
    maxLength: 500,
    rejectNonDefaultPort: true,
  });
  if (!res.ok) return res;
  if (hasNonAsciiOrPunycode(res.hostname)) {
    return { ok: false, reason: 'Unicode or punycode hostname is not allowed for official URLs' };
  }
  if (!isApprovedGovBdHostname(res.hostname)) {
    return { ok: false, reason: 'Official URL must use a valid .gov.bd hostname' };
  }
  try {
    const parsed = new URL(res.url);
    const redirectErr = checkCrossHostRedirectParam(parsed);
    if (redirectErr) return { ok: false, reason: redirectErr };
  } catch {
    return { ok: false, reason: 'URL is malformed' };
  }
  return { ok: true, value: res.url };
}

function isValidShortDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidStringArray(value: unknown, maxLen: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maxLen &&
    value.every((item) => typeof item === 'string')
  );
}

function isValidIdArray(value: unknown, maxLen: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maxLen &&
    value.every((item) => isValidId(item))
  );
}

function validateFeeInfo(value: unknown): ValidationResult<ServiceFeeInfo> {
  if (!isPlainObject(value)) {
    return { ok: false, reason: 'fees must be an object' };
  }
  const unexpectedFeeKeys = Object.keys(value).filter((k) => !FEE_ALLOWED_KEYS.has(k));
  if (unexpectedFeeKeys.length > 0) {
    return { ok: false, reason: `fees contains unexpected field(s): ${unexpectedFeeKeys.join(', ')}` };
  }
  if (typeof value.status !== 'string' || !VALID_FEE_TIME_STATUSES.has(value.status)) {
    return { ok: false, reason: 'fees.status is invalid' };
  }
  if (!isValidString(value.summary_bn, 0, 1000) || !isValidString(value.summary_en, 0, 1000)) {
    return { ok: false, reason: 'fees.summary_bn/summary_en must be strings (0-1000 chars)' };
  }
  if (value.details_bn !== undefined && !isValidStringArray(value.details_bn, 30)) {
    return { ok: false, reason: 'fees.details_bn must be a string array' };
  }
  if (value.details_en !== undefined && !isValidStringArray(value.details_en, 30)) {
    return { ok: false, reason: 'fees.details_en must be a string array' };
  }
  if (value.source_id !== undefined && !isValidId(value.source_id)) {
    return { ok: false, reason: 'fees.source_id is invalid' };
  }
  return {
    ok: true,
    value: {
      status: value.status as VerificationStatus | 'unknown',
      summary_bn: value.summary_bn,
      summary_en: value.summary_en,
      ...(value.details_bn !== undefined ? { details_bn: value.details_bn } : {}),
      ...(value.details_en !== undefined ? { details_en: value.details_en } : {}),
      ...(value.source_id !== undefined ? { source_id: value.source_id } : {}),
    },
  };
}

function validateProcessingTimeInfo(value: unknown): ValidationResult<ProcessingTimeInfo> {
  if (!isPlainObject(value)) {
    return { ok: false, reason: 'processing_time must be an object' };
  }
  const unexpectedTimeKeys = Object.keys(value).filter((k) => !PROCESSING_TIME_ALLOWED_KEYS.has(k));
  if (unexpectedTimeKeys.length > 0) {
    return {
      ok: false,
      reason: `processing_time contains unexpected field(s): ${unexpectedTimeKeys.join(', ')}`,
    };
  }
  if (typeof value.status !== 'string' || !VALID_FEE_TIME_STATUSES.has(value.status)) {
    return { ok: false, reason: 'processing_time.status is invalid' };
  }
  if (!isValidString(value.summary_bn, 0, 1000) || !isValidString(value.summary_en, 0, 1000)) {
    return { ok: false, reason: 'processing_time.summary_bn/summary_en must be strings (0-1000 chars)' };
  }
  return {
    ok: true,
    value: {
      status: value.status as VerificationStatus | 'unknown',
      summary_bn: value.summary_bn,
      summary_en: value.summary_en,
    },
  };
}

export function validateGovernmentService(
  raw: unknown,
  docId?: string
): ValidationResult<GovernmentService> {
  if (!isPlainObject(raw)) {
    return { ok: false, reason: 'document is not an object' };
  }
  if (!isValidId(raw.id)) {
    return { ok: false, reason: 'invalid or missing id' };
  }
  if (docId !== undefined && raw.id !== docId) {
    return { ok: false, reason: `id mismatch (data.id="${raw.id}" !== docId="${docId}")` };
  }
  if (!isValidString(raw.name_bn, 2, 200)) {
    return { ok: false, reason: 'invalid or missing name_bn' };
  }
  if (!isValidString(raw.name_en, 2, 200)) {
    return { ok: false, reason: 'invalid or missing name_en' };
  }
  if (!isValidString(raw.short_title_bn, 2, 120)) {
    return { ok: false, reason: 'invalid or missing short_title_bn' };
  }
  if (!isValidString(raw.short_title_en, 2, 120)) {
    return { ok: false, reason: 'invalid or missing short_title_en' };
  }
  if (typeof raw.category !== 'string' || !VALID_CATEGORIES.has(raw.category)) {
    return { ok: false, reason: 'invalid or missing category' };
  }
  if (!isValidString(raw.description_bn, 4, 2000)) {
    return { ok: false, reason: 'invalid or missing description_bn' };
  }
  if (!isValidString(raw.description_en, 4, 2000)) {
    return { ok: false, reason: 'invalid or missing description_en' };
  }
  if (typeof raw.application_method !== 'string' || !VALID_METHODS.has(raw.application_method)) {
    return { ok: false, reason: 'invalid or missing application_method' };
  }
  if (!isValidId(raw.office_id)) {
    return { ok: false, reason: 'invalid or missing office_id' };
  }
  const officialUrlRes = validateSafeHttpsUrl(raw.official_url);
  if (!officialUrlRes.ok) {
    return { ok: false, reason: `invalid or missing official_url (${officialUrlRes.reason})` };
  }
  if (!isValidShortDate(raw.last_verified)) {
    return { ok: false, reason: 'invalid or missing last_verified' };
  }
  if (typeof raw.verification_status !== 'string' || !VALID_STATUSES.has(raw.verification_status)) {
    return { ok: false, reason: 'invalid or missing verification_status' };
  }
  if (raw.verification_status === 'verified' && isQuarantinedHost(officialUrlRes.value)) {
    return { ok: false, reason: 'quarantined official_url cannot have status "verified"' };
  }
  if (typeof raw.popular !== 'boolean') {
    return { ok: false, reason: 'invalid or missing popular boolean' };
  }
  if (!isValidShortDate(raw.updated_at)) {
    return { ok: false, reason: 'invalid or missing updated_at' };
  }

  // Optional fields: if present, must match expected schema
  if (raw.keywords !== undefined && !isValidStringArray(raw.keywords, 20)) {
    return { ok: false, reason: 'keywords must be a string array (<=20)' };
  }
  if (raw.source_ids !== undefined && !isValidIdArray(raw.source_ids, 10)) {
    return { ok: false, reason: 'source_ids must be an array of valid IDs (<=10)' };
  }
  if (raw.required_document_ids !== undefined && !isValidIdArray(raw.required_document_ids, 20)) {
    return { ok: false, reason: 'required_document_ids must be an array of valid IDs (<=20)' };
  }
  if (raw.related_service_ids !== undefined && !isValidIdArray(raw.related_service_ids, 10)) {
    return { ok: false, reason: 'related_service_ids must be an array of valid IDs (<=10)' };
  }
  if (raw.eligibility_summary_bn !== undefined && !isValidStringArray(raw.eligibility_summary_bn, 10)) {
    return { ok: false, reason: 'eligibility_summary_bn must be a string array (<=10)' };
  }
  if (raw.eligibility_summary_en !== undefined && !isValidStringArray(raw.eligibility_summary_en, 10)) {
    return { ok: false, reason: 'eligibility_summary_en must be a string array (<=10)' };
  }
  if (raw.verification_note_bn !== undefined && !isValidString(raw.verification_note_bn, 0, 600)) {
    return { ok: false, reason: 'verification_note_bn must be a string (0-600 chars)' };
  }
  if (raw.verification_note_en !== undefined && !isValidString(raw.verification_note_en, 0, 600)) {
    return { ok: false, reason: 'verification_note_en must be a string (0-600 chars)' };
  }

  let fees: ServiceFeeInfo = {
    status: 'unknown',
    summary_bn: 'এই তথ্যটি যাচাই করা যায়নি।',
    summary_en: 'Fee information not yet verified.',
  };
  if (raw.fees !== undefined) {
    const feeRes = validateFeeInfo(raw.fees);
    if (!feeRes.ok) return { ok: false, reason: feeRes.reason };
    fees = feeRes.value;
  }

  let processingTime: ProcessingTimeInfo = {
    status: 'unknown',
    summary_bn: 'এই তথ্যটি যাচাই করা যায়নি।',
    summary_en: 'Processing time not yet verified.',
  };
  if (raw.processing_time !== undefined) {
    const timeRes = validateProcessingTimeInfo(raw.processing_time);
    if (!timeRes.ok) return { ok: false, reason: timeRes.reason };
    processingTime = timeRes.value;
  }

  return {
    ok: true,
    value: {
      id: raw.id,
      name_bn: raw.name_bn,
      name_en: raw.name_en,
      short_title_bn: raw.short_title_bn,
      short_title_en: raw.short_title_en,
      category: raw.category as ServiceCategory,
      description_bn: raw.description_bn,
      description_en: raw.description_en,
      keywords: (raw.keywords as string[] | undefined) ?? [],
      application_method: raw.application_method as ApplicationMethod,
      office_id: raw.office_id,
      official_url: officialUrlRes.value,
      source_ids: (raw.source_ids as string[] | undefined) ?? [],
      required_document_ids: (raw.required_document_ids as string[] | undefined) ?? [],
      eligibility_summary_bn: (raw.eligibility_summary_bn as string[] | undefined) ?? [],
      eligibility_summary_en: (raw.eligibility_summary_en as string[] | undefined) ?? [],
      fees,
      processing_time: processingTime,
      last_verified: raw.last_verified,
      verification_status: raw.verification_status as VerificationStatus,
      ...(raw.verification_note_bn !== undefined ? { verification_note_bn: raw.verification_note_bn } : {}),
      ...(raw.verification_note_en !== undefined ? { verification_note_en: raw.verification_note_en } : {}),
      related_service_ids: (raw.related_service_ids as string[] | undefined) ?? [],
      popular: raw.popular,
      updated_at: raw.updated_at,
    },
  };
}

export function validateDocumentItem(raw: unknown, docId?: string): ValidationResult<DocumentItem> {
  if (!isPlainObject(raw)) return { ok: false, reason: 'document is not an object' };
  if (!isValidId(raw.id)) return { ok: false, reason: 'invalid or missing id' };
  if (docId !== undefined && raw.id !== docId) {
    return { ok: false, reason: `id mismatch (data.id="${raw.id}" !== docId="${docId}")` };
  }
  if (!isValidString(raw.name_bn, 2, 200) || !isValidString(raw.name_en, 2, 200)) {
    return { ok: false, reason: 'invalid or missing name_bn/name_en' };
  }
  if (!isValidString(raw.description_bn, 2, 1000) || !isValidString(raw.description_en, 2, 1000)) {
    return { ok: false, reason: 'invalid or missing description_bn/description_en' };
  }
  if (typeof raw.mandatory !== 'boolean') {
    return { ok: false, reason: 'invalid or missing mandatory boolean' };
  }
  if (raw.notes_bn !== undefined && !isValidString(raw.notes_bn, 0, 500)) {
    return { ok: false, reason: 'invalid notes_bn' };
  }
  if (raw.notes_en !== undefined && !isValidString(raw.notes_en, 0, 500)) {
    return { ok: false, reason: 'invalid notes_en' };
  }
  return {
    ok: true,
    value: {
      id: raw.id,
      name_bn: raw.name_bn,
      name_en: raw.name_en,
      description_bn: raw.description_bn,
      description_en: raw.description_en,
      mandatory: raw.mandatory,
      ...(raw.notes_bn !== undefined ? { notes_bn: raw.notes_bn } : {}),
      ...(raw.notes_en !== undefined ? { notes_en: raw.notes_en } : {}),
    },
  };
}

export function validateGovernmentOffice(
  raw: unknown,
  docId?: string
): ValidationResult<GovernmentOffice> {
  if (!isPlainObject(raw)) return { ok: false, reason: 'document is not an object' };
  if (!isValidId(raw.id)) return { ok: false, reason: 'invalid or missing id' };
  if (docId !== undefined && raw.id !== docId) {
    return { ok: false, reason: `id mismatch (data.id="${raw.id}" !== docId="${docId}")` };
  }
  if (!isValidString(raw.name_bn, 2, 240) || !isValidString(raw.name_en, 2, 240)) {
    return { ok: false, reason: 'invalid or missing name_bn/name_en' };
  }
  if (!isValidString(raw.jurisdiction_bn, 2, 400) || !isValidString(raw.jurisdiction_en, 2, 400)) {
    return { ok: false, reason: 'invalid or missing jurisdiction_bn/jurisdiction_en' };
  }
  const websiteUrlRes = validateSafeHttpsUrl(raw.website_url);
  if (!websiteUrlRes.ok) {
    return { ok: false, reason: `invalid or missing website_url (${websiteUrlRes.reason})` };
  }
  if (raw.helpline !== undefined && !isValidString(raw.helpline, 1, 80)) {
    return { ok: false, reason: 'invalid helpline' };
  }
  return {
    ok: true,
    value: {
      id: raw.id,
      name_bn: raw.name_bn,
      name_en: raw.name_en,
      jurisdiction_bn: raw.jurisdiction_bn,
      jurisdiction_en: raw.jurisdiction_en,
      website_url: websiteUrlRes.value,
      ...(raw.helpline !== undefined ? { helpline: raw.helpline } : {}),
    },
  };
}

export function validateOfficialSource(
  raw: unknown,
  docId?: string
): ValidationResult<OfficialSource> {
  if (!isPlainObject(raw)) return { ok: false, reason: 'document is not an object' };
  if (!isValidId(raw.id)) return { ok: false, reason: 'invalid or missing id' };
  if (docId !== undefined && raw.id !== docId) {
    return { ok: false, reason: `id mismatch (data.id="${raw.id}" !== docId="${docId}")` };
  }
  if (!isValidString(raw.title_bn, 2, 240) || !isValidString(raw.title_en, 2, 240)) {
    return { ok: false, reason: 'invalid or missing title_bn/title_en' };
  }
  if (!isValidString(raw.authority_bn, 2, 240) || !isValidString(raw.authority_en, 2, 240)) {
    return { ok: false, reason: 'invalid or missing authority_bn/authority_en' };
  }
  const sourceUrlRes = validateSafeHttpsUrl(raw.url);
  if (!sourceUrlRes.ok) {
    return { ok: false, reason: `invalid or missing url (${sourceUrlRes.reason})` };
  }
  if (!isValidShortDate(raw.last_verified)) {
    return { ok: false, reason: 'invalid or missing last_verified' };
  }
  if (typeof raw.status !== 'string' || !VALID_STATUSES.has(raw.status)) {
    return { ok: false, reason: 'invalid or missing status' };
  }
  if (raw.status === 'verified' && isQuarantinedHost(sourceUrlRes.value)) {
    return { ok: false, reason: 'quarantined url cannot have status "verified"' };
  }
  return {
    ok: true,
    value: {
      id: raw.id,
      title_bn: raw.title_bn,
      title_en: raw.title_en,
      authority_bn: raw.authority_bn,
      authority_en: raw.authority_en,
      url: sourceUrlRes.value,
      last_verified: raw.last_verified,
      status: raw.status as VerificationStatus,
    },
  };
}

export function validateEligibilityRule(
  raw: unknown,
  docId?: string
): ValidationResult<EligibilityRule> {
  if (!isPlainObject(raw)) return { ok: false, reason: 'document is not an object' };
  if (!isValidId(raw.id)) return { ok: false, reason: 'invalid or missing id' };
  if (docId !== undefined && raw.id !== docId) {
    return { ok: false, reason: `id mismatch (data.id="${raw.id}" !== docId="${docId}")` };
  }
  if (!isValidId(raw.service_id)) return { ok: false, reason: 'invalid or missing service_id' };
  if (!isValidString(raw.code, 2, 64)) return { ok: false, reason: 'invalid or missing code' };
  if (!isValidString(raw.title_bn, 2, 240) || !isValidString(raw.title_en, 2, 240)) {
    return { ok: false, reason: 'invalid or missing title_bn/title_en' };
  }
  if (!isValidString(raw.condition_expression, 2, 500)) {
    return { ok: false, reason: 'invalid or missing condition_expression' };
  }
  if (!isValidString(raw.outcome_bn, 2, 1200) || !isValidString(raw.outcome_en, 2, 1200)) {
    return { ok: false, reason: 'invalid or missing outcome_bn/outcome_en' };
  }
  if (!isValidId(raw.source_id)) return { ok: false, reason: 'invalid or missing source_id' };

  let conditions: Record<string, string | boolean> = {};
  if (raw.conditions !== undefined) {
    if (!isPlainObject(raw.conditions)) {
      return { ok: false, reason: 'conditions must be an object' };
    }
    const entries = Object.entries(raw.conditions);
    if (entries.length > 20) {
      return { ok: false, reason: 'conditions may contain at most 20 entries' };
    }
    for (const [k, v] of entries) {
      if (!CONDITION_KEY_REGEX.test(k)) {
        return { ok: false, reason: `conditions key "${k}" is invalid` };
      }
      if (typeof v !== 'string' && typeof v !== 'boolean') {
        return { ok: false, reason: `conditions.${k} must be string or boolean` };
      }
      if (typeof v === 'string' && v.length > 200) {
        return { ok: false, reason: `conditions.${k} must be at most 200 chars` };
      }
      conditions[k] = v;
    }
  }
  if (raw.applies_to_bn !== undefined && !isValidString(raw.applies_to_bn, 0, 300)) {
    return { ok: false, reason: 'invalid applies_to_bn' };
  }
  if (raw.applies_to_en !== undefined && !isValidString(raw.applies_to_en, 0, 300)) {
    return { ok: false, reason: 'invalid applies_to_en' };
  }
  if (raw.required_document_ids !== undefined && !isValidIdArray(raw.required_document_ids, 20)) {
    return { ok: false, reason: 'invalid required_document_ids (must be valid IDs)' };
  }
  if (
    raw.recommended_next_action_bn !== undefined &&
    !isValidString(raw.recommended_next_action_bn, 0, 600)
  ) {
    return { ok: false, reason: 'invalid recommended_next_action_bn' };
  }
  if (
    raw.recommended_next_action_en !== undefined &&
    !isValidString(raw.recommended_next_action_en, 0, 600)
  ) {
    return { ok: false, reason: 'invalid recommended_next_action_en' };
  }
  if (
    raw.priority !== undefined &&
    (typeof raw.priority !== 'number' ||
      !Number.isInteger(raw.priority) ||
      raw.priority < 0 ||
      raw.priority > 1000)
  ) {
    return { ok: false, reason: 'invalid priority (must be integer 0-1000)' };
  }

  return {
    ok: true,
    value: {
      id: raw.id,
      service_id: raw.service_id,
      code: raw.code,
      title_bn: raw.title_bn,
      title_en: raw.title_en,
      condition_expression: raw.condition_expression,
      conditions,
      outcome_bn: raw.outcome_bn,
      outcome_en: raw.outcome_en,
      applies_to_bn: (raw.applies_to_bn as string | undefined) ?? '',
      applies_to_en: (raw.applies_to_en as string | undefined) ?? '',
      required_document_ids: (raw.required_document_ids as string[] | undefined) ?? [],
      recommended_next_action_bn: (raw.recommended_next_action_bn as string | undefined) ?? '',
      recommended_next_action_en: (raw.recommended_next_action_en as string | undefined) ?? '',
      priority: (raw.priority as number | undefined) ?? 0,
      source_id: raw.source_id,
    },
  };
}

export function validateApplicationStep(
  raw: unknown,
  docId?: string
): ValidationResult<ApplicationStep> {
  if (!isPlainObject(raw)) return { ok: false, reason: 'document is not an object' };
  if (!isValidId(raw.id)) return { ok: false, reason: 'invalid or missing id' };
  if (docId !== undefined && raw.id !== docId) {
    return { ok: false, reason: `id mismatch (data.id="${raw.id}" !== docId="${docId}")` };
  }
  if (!isValidId(raw.service_id)) return { ok: false, reason: 'invalid or missing service_id' };
  if (
    typeof raw.step_number !== 'number' ||
    !Number.isInteger(raw.step_number) ||
    raw.step_number < 1 ||
    raw.step_number > 50
  ) {
    return { ok: false, reason: 'invalid step_number (must be integer 1-50)' };
  }
  if (!isValidString(raw.title_bn, 2, 200) || !isValidString(raw.title_en, 2, 200)) {
    return { ok: false, reason: 'invalid or missing title_bn/title_en' };
  }
  if (!isValidString(raw.description_bn, 2, 1200) || !isValidString(raw.description_en, 2, 1200)) {
    return { ok: false, reason: 'invalid or missing description_bn/description_en' };
  }
  if (typeof raw.channel !== 'string' || !VALID_METHODS.has(raw.channel)) {
    return { ok: false, reason: 'invalid or missing channel' };
  }
  let optionalUrl: string | undefined;
  if (raw.optional_url !== undefined) {
    const optUrlRes = validateSafeHttpsUrl(raw.optional_url);
    if (!optUrlRes.ok) {
      return { ok: false, reason: `invalid optional_url (${optUrlRes.reason})` };
    }
    optionalUrl = optUrlRes.value;
  }
  return {
    ok: true,
    value: {
      id: raw.id,
      service_id: raw.service_id,
      step_number: raw.step_number,
      title_bn: raw.title_bn,
      title_en: raw.title_en,
      description_bn: raw.description_bn,
      description_en: raw.description_en,
      channel: raw.channel as ApplicationMethod,
      ...(optionalUrl !== undefined ? { optional_url: optionalUrl } : {}),
    },
  };
}

export function validateServiceFAQ(raw: unknown, docId?: string): ValidationResult<ServiceFAQ> {
  if (!isPlainObject(raw)) return { ok: false, reason: 'document is not an object' };
  if (!isValidId(raw.id)) return { ok: false, reason: 'invalid or missing id' };
  if (docId !== undefined && raw.id !== docId) {
    return { ok: false, reason: `id mismatch (data.id="${raw.id}" !== docId="${docId}")` };
  }
  if (!isValidId(raw.service_id)) return { ok: false, reason: 'invalid or missing service_id' };
  if (!isValidString(raw.question_bn, 2, 400) || !isValidString(raw.question_en, 2, 400)) {
    return { ok: false, reason: 'invalid or missing question_bn/question_en' };
  }
  if (!isValidString(raw.answer_bn, 2, 1600) || !isValidString(raw.answer_en, 2, 1600)) {
    return { ok: false, reason: 'invalid or missing answer_bn/answer_en' };
  }
  if (raw.source_id !== undefined && !isValidId(raw.source_id)) {
    return { ok: false, reason: 'invalid source_id' };
  }
  return {
    ok: true,
    value: {
      id: raw.id,
      service_id: raw.service_id,
      question_bn: raw.question_bn,
      question_en: raw.question_en,
      answer_bn: raw.answer_bn,
      answer_en: raw.answer_en,
      ...(raw.source_id !== undefined ? { source_id: raw.source_id } : {}),
    },
  };
}

export function validateCollection<T extends { id: string }>(
  collectionName: KnowledgeCollectionName,
  rawDocs: RawDocumentRecord[],
  validator: (raw: unknown, docId?: string) => ValidationResult<T>
): { valid: T[]; invalid: InvalidRecordInfo[] } {
  const valid: T[] = [];
  const invalid: InvalidRecordInfo[] = [];
  const seenIds = new Set<string>();

  for (const record of rawDocs) {
    const res = validator(record.data, record.docId);
    if (!res.ok) {
      invalid.push({
        collection: collectionName,
        docId: record.docId || '<unknown>',
        reason: res.reason,
      });
      continue;
    }
    if (seenIds.has(res.value.id)) {
      invalid.push({
        collection: collectionName,
        docId: record.docId,
        reason: `duplicate document id "${res.value.id}"`,
      });
      continue;
    }
    seenIds.add(res.value.id);
    valid.push(res.value);
  }

  return { valid, invalid };
}

/**
 * Exact field allowlists for all 7 repository-managed Knowledge Base collections.
 * Use during PR validation, Admin draft JSON validation, and regression tests to detect schema drift early.
 */
export const KNOWLEDGE_COLLECTION_ALLOWED_KEYS: Readonly<
  Record<KnowledgeCollectionName, ReadonlySet<string>>
> = {
  government_services: new Set([
    'id',
    'name_bn',
    'name_en',
    'short_title_bn',
    'short_title_en',
    'category',
    'description_bn',
    'description_en',
    'keywords',
    'application_method',
    'office_id',
    'official_url',
    'source_ids',
    'required_document_ids',
    'eligibility_summary_bn',
    'eligibility_summary_en',
    'fees',
    'processing_time',
    'last_verified',
    'verification_status',
    'verification_note_bn',
    'verification_note_en',
    'related_service_ids',
    'popular',
    'updated_at',
  ]),
  documents: new Set([
    'id',
    'name_bn',
    'name_en',
    'description_bn',
    'description_en',
    'mandatory',
    'notes_bn',
    'notes_en',
  ]),
  government_offices: new Set([
    'id',
    'name_bn',
    'name_en',
    'jurisdiction_bn',
    'jurisdiction_en',
    'website_url',
    'helpline',
  ]),
  official_sources: new Set([
    'id',
    'title_bn',
    'title_en',
    'authority_bn',
    'authority_en',
    'url',
    'last_verified',
    'status',
  ]),
  eligibility_rules: new Set([
    'id',
    'service_id',
    'code',
    'title_bn',
    'title_en',
    'condition_expression',
    'conditions',
    'outcome_bn',
    'outcome_en',
    'applies_to_bn',
    'applies_to_en',
    'required_document_ids',
    'recommended_next_action_bn',
    'recommended_next_action_en',
    'priority',
    'source_id',
  ]),
  application_steps: new Set([
    'id',
    'service_id',
    'step_number',
    'title_bn',
    'title_en',
    'description_bn',
    'description_en',
    'channel',
    'optional_url',
  ]),
  faqs: new Set([
    'id',
    'service_id',
    'question_bn',
    'question_en',
    'answer_bn',
    'answer_en',
    'source_id',
  ]),
};

/**
 * Verifies that a Knowledge Base record payload contains no unexpected/shadow fields
 * outside the canonical schema allowlist for that collection.
 */
export function validateStrictWriteKeys(
  collectionName: KnowledgeCollectionName,
  raw: unknown
): ValidationResult<string[]> {
  if (!isPlainObject(raw)) {
    return { ok: false, reason: 'document is not an object' };
  }
  const allowed = KNOWLEDGE_COLLECTION_ALLOWED_KEYS[collectionName];
  const unexpected = Object.keys(raw).filter((k) => !allowed.has(k));
  if (unexpected.length > 0) {
    return {
      ok: false,
      reason: `unexpected field(s) outside schema allowlist: ${unexpected.join(', ')}`,
    };
  }
  return { ok: true, value: Object.keys(raw) };
}

