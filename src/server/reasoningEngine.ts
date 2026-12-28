import type { KnowledgeBaseSnapshot } from '../shared/knowledgeValidators.ts';
import type {
  AmbiguousCandidate,
  EligibilityRule,
  FollowUpQuestion,
  FreshnessAssessment,
  GovernmentService,
  GuidanceIntent,
  Language,
  MatchQuality,
  MissingInformationItem,
  OfficialSource,
  ReasoningTraceItem,
  StructuredAssistantResponse,
} from '../shared/types.ts';

export interface ReasoningInput {
  query: string;
  language: Language;
  slots?: Record<string, string | boolean>;
  serviceOverrideId?: string;
  /** Optional explicit clock for deterministic freshness evaluation in tests. */
  referenceDate?: Date;
}

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;

/**
 * Canonicalizes Bangla & Latin text consistently across both queries and
 * Knowledge Base metadata so precomposed vs decomposed nukta variants
 * (e.g. "খতিয়ান" U+09DF vs "খতিয়ান" U+09AF+U+09BC) match deterministically.
 */
export function normalizeBanglaText(text: string): string {
  return text
    .normalize('NFC')
    .replace(ZERO_WIDTH_RE, '')
    // Fold precomposed Bangla nukta letters to consistent decomposed form used in repository KB
    .replace(/\u09DF/g, '\u09AF\u09BC') // য় -> য়
    .replace(/\u09DC/g, '\u09A1\u09BC') // ড় -> ড়
    .replace(/\u09DD/g, '\u09A2\u09BC') // ঢ় -> ঢ়
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeQuery(text: string): string {
  return normalizeBanglaText(text);
}

/**
 * Safe input-query normalization rules for common Banglish transliterations,
 * spelling variants, and frequent typos.
 *
 * IMPORTANT: These rewrites ONLY canonicalize user phrasing into neutral
 * bilingual civic terms. Matching still runs strictly against active
 * `snapshot.services` metadata — deleting a service or removing its keywords
 * in Admin immediately disables matching (zero legacy keyword resurrection).
 */
const QUERY_ALIAS_PATTERNS: Array<[RegExp, string]> = [
  // Multi-word Banglish phrases
  [/\bjonmo\s+nibond[ho]+n\b/gi, 'জন্ম নিবন্ধন'],
  [/\bjonmo\s+sonod\b/gi, 'জন্ম সনদ'],
  [/\bjomir\s+namjari\b/gi, 'জমির নামজারি'],
  [/\be[\s-]?namjari\b/gi, 'ই-নামজারি'],
  [/\bvoter\s+id\b/gi, 'ভোটার আইডি'],
  [/\bdokan(?:er)?\s+licen[cs]e\b/gi, 'দোকান লাইসেন্স'],
  [/\btrade\s+licen[cs]e\b/gi, 'trade license'],
  [/\btrde\s+licen[cs]e\b/gi, 'trade license'],
  [/\bbusiness\s+licen[cs]e\b/gi, 'business license'],
  // Single-word Banglish / typo variants
  [/\bnamjari\b/gi, 'নামজারি'],
  [/\bjonmo\b/gi, 'জন্ম'],
  [/\bnibond[ho]+n\b/gi, 'নিবন্ধন'],
  [/\bkhoti[ya]+n\b/gi, 'খতিয়ান'],
  [/\bpas+por?t\b/gi, 'passport'],
  [/\be[\s-]?pas+por?t\b/gi, 'epassport'],
  [/\bdocum[ea]?nts?\b/gi, 'documents'],
  [/\blicence\b/gi, 'license'],
  [/\btrde\b/gi, 'trade'],
  [/\bnaam\b/gi, 'নাম'],
  [/\bbanan\b/gi, 'বানান'],
  [/\bthikana\b/gi, 'ঠিকানা'],
  [/\bdokan(?:er)?\b/gi, 'দোকান'],
  [/\bjomir?\b/gi, 'জমির'],
  [/\bshongshodhon\b/gi, 'সংশোধন'],
  // Bangla spelling variants
  [/পাসপোট/g, 'পাসপোর্ট'],
  [/পাসপোরট/g, 'পাসপোর্ট'],
  [/নিবন্দন/g, 'নিবন্ধন'],
  [/এনাইডি/g, 'nid'],
  [/এন\.?\s*আই\.?\s*ডি/g, 'nid'],
  [/ক্লিয়ারেন্স/g, 'ক্লিয়ারেন্স'],
  [/ক্লিয়ারেনস/g, 'ক্লিয়ারেন্স'],
  [/লাইসেনস/g, 'লাইসেন্স'],
  [/খতিয়ান/g, 'খতিয়ান'],
  [/সংশোদন/g, 'সংশোধন'],
];

export function expandQueryForMatching(rawQuery: string): string {
  let q = normalizeQuery(rawQuery);
  for (const [pattern, replacement] of QUERY_ALIAS_PATTERNS) {
    q = q.replace(pattern, replacement);
  }
  return normalizeQuery(q);
}

const INTENT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'how', 'what', 'when', 'where', 'can', 'apply', 'service',
  'bangladesh', 'govt', 'government', 'need', 'want', 'get', 'info', 'information', 'online',
  'form', 'new', 'fee', 'fees', 'cost', 'time', 'rule', 'rules', 'process', 'about', 'from',
  'certificate', 'correction', 'license', 'licence', 'renewal', 'renew', 'registration',
  'card', 'portal', 'application', 'status', 'check', 'verify', 'verification', 'document',
  'documents', 'paper', 'papers', 'office', 'number', 'copy', 'record', 'records', 'update',
  'my', 'on', 'to', 'in', 'of', 'fix', 'change', 'should', 'first', 'before', 'or', 'which',
  'আমি', 'আমার', 'কি', 'কী', 'করে', 'করতে', 'চাই', 'হবে', 'হয়', 'জন্য', 'সেবা', 'সরকারি',
  'আবেদন', 'নিয়ম', 'তথ্য', 'কোথায়', 'কত', 'টাকা', 'ফি', 'সময়', 'নতুন', 'ও', 'এবং', 'এর',
  'একটি', 'করার', 'হতে', 'কেমন', 'কেন', 'কোন', 'কাগজপত্র', 'প্রয়োজনীয়', 'কিভাবে', 'পাব',
  'সার্টিফিকেট', 'সনদ', 'সংশোধন', 'লাইসেন্স', 'নবায়ন', 'নিবন্ধন', 'কার্ড', 'পোর্টাল',
  'অনলাইন', 'কপি', 'নম্বর', 'যাচাই', 'অফিস', 'লাগে', 'লাগবে', 'করব', 'রেকর্ড',
  'ঠিক', 'কাগজ', 'নাকি', 'কোনটা', 'আগে', 'আর', 'মধ্যে', 'ভুল', 'বানান', 'তারিখ',
]);

/**
 * Single-word domain umbrella nouns that refer to a broad topic rather than a
 * specific government service procedure. They must NOT independently trigger a
 * service match without a multi-word phrase or a corroborating service-specific
 * term (e.g. "নামজারি", "mutation", "trade license", "police clearance", "pcc").
 */
const BROAD_SINGLE_WORD_TERMS = new Set([
  'জমি',
  'জমির',
  'ভূমি',
  'land',
  'trade',
  'police',
  'পুলিশ',
  'ব্যবসা',
  'দোকান',
]);

function extractTokens(text: string): string[] {
  return normalizeQuery(text)
    .split(/[\s,।?!:;()[\]{}"'\/\\\-–—]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function extractIntentTokens(query: string): string[] {
  return extractTokens(query).filter((t) => t.length >= 3 && !INTENT_STOPWORDS.has(t));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches a phrase inside a normalized query.
 * Pure ASCII short terms (e.g. "nid", "pcc", "dip") require non-alphanumeric word boundaries
 * to avoid false substring hits (e.g. "dip" inside "diploma" or "nid" inside "monid").
 */
function matchesPhrase(normalizedQuery: string, rawTerm: string): boolean {
  const term = normalizeQuery(rawTerm);
  if (term.length < 2) return false;
  if (/^[a-z0-9-]+$/i.test(term) && term.length <= 5) {
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(term)}($|[^a-z0-9])`, 'i');
    return pattern.test(normalizedQuery);
  }
  return normalizedQuery.includes(term);
}

function hasAnyNormalized(q: string, needles: string[]): boolean {
  return needles.some((n) => q.includes(normalizeQuery(n)));
}

function stripDateOfBirthFieldMentions(q: string): string {
  // Prevent the field name "জন্ম তারিখ" (date of birth) from masquerading as the
  // standalone service word "জন্ম" (birth registration) during token matching.
  return q
    .replace(new RegExp(normalizeQuery('জন্ম তারিখ').replace(/\s+/g, '\\s+'), 'g'), 'dob_field')
    .replace(/\bdate\s+of\s+birth\b/g, 'dob_field');
}

function isComparisonOrOrderingQuery(q: string): boolean {
  return (
    hasAnyNormalized(q, ['নাকি', 'কোনটা', 'কোনটি', 'আগে', 'প্রথমে', 'পার্থক্য', 'তুলনা', 'বনাম']) ||
    /\b(which\s+one|first|before|vs\.?|versus|compare|difference|or\s+should)\b/i.test(q) ||
    (/\bor\b/i.test(q) && /\b(should|apply|need|which|first|before|between)\b/i.test(q))
  );
}

function hasBroadLandCorrectionIntent(rawNormalized: string, expanded: string): boolean {
  const combined = `${rawNormalized} ${expanded}`;
  const hasLandDomain = hasAnyNormalized(combined, ['জমি', 'জমির', 'ভূমি']) || /\bland\b/.test(combined);
  if (!hasLandDomain) return false;
  // Moon/fictional or market-price/farming queries are out-of-scope, NOT land service ambiguity
  if (hasAnyNormalized(combined, ['চাঁদ', 'চাঁদে', 'বাজার দাম', 'গল্প']) || /\b(moon|price|farming)\b/.test(combined)) {
    return false;
  }
  return (
    hasAnyNormalized(combined, ['ঠিক কর', 'সংশোধন', 'কাগজ', 'দলিল ঠিক']) ||
    /\b(papers?|documents?|fix|correct|update)\b/.test(combined)
  );
}

function hasUnderspecifiedIdentityCorrectionIntent(q: string): boolean {
  const hasCorrectionVerb =
    hasAnyNormalized(q, ['সংশোধন', 'ঠিক কর', 'পরিবর্তন']) ||
    /\b(correct(?:ion)?|fix|change|update)\b/.test(q);
  const hasPersonalField =
    hasAnyNormalized(q, ['নাম', 'জন্ম তারিখ', 'dob_field', 'ঠিকানা', 'বয়স']) ||
    /\b(name|date of birth|dob|address)\b/.test(q);
  if (!hasCorrectionVerb || !hasPersonalField) return false;
  const mentionsSpecificDoc =
    hasAnyNormalized(q, [
      'জন্ম নিবন্ধন',
      'জন্ম সনদ',
      'bdris',
      'ভোটার',
      'জাতীয় পরিচয়পত্র',
      'পরিচয়পত্র',
      'পাসপোর্ট',
      'নামজারি',
      'খতিয়ান',
      'জমি',
      'এসএসসি',
      'এইচএসসি',
    ]) ||
    /\b(birth\s+reg(?:istration)?|birth\s+cert(?:ificate)?|bdris|nid|passport|land|ssc|hsc|jsc)\b/.test(q);
  return !mentionsSpecificDoc;
}

export interface ServiceCandidateScore {
  id: string;
  name_bn: string;
  name_en: string;
  score: number;
  exactTitleMatch: boolean;
  matchedPhraseLen: number;
  matchedDistinctiveTokens: number;
  keywordHits: number;
  signals: string[];
}

export interface ServiceRankingResult {
  candidates: ServiceCandidateScore[];
  matchLevel: MatchQuality['level'];
  margin: number | null;
  signals: string[];
  clarificationReason:
    | 'multi_service_comparison'
    | 'close_score_ambiguity'
    | 'broad_land_domain'
    | 'underspecified_identity_correction'
    | null;
  overrideRejected: boolean;
}

/**
 * Ranks all active services strictly from the authoritative KnowledgeBaseSnapshot
 * metadata (no hardcoded service-ID shortcuts or legacy keyword resurrection).
 */
export function rankServiceCandidates(
  query: string,
  snapshot: KnowledgeBaseSnapshot,
  overrideId?: string
): ServiceRankingResult {
  const activeServices = snapshot.services;
  if (activeServices.length === 0) {
    return {
      candidates: [],
      matchLevel: 'insufficient',
      margin: null,
      signals: [],
      clarificationReason: null,
      overrideRejected: false,
    };
  }

  const activeById = new Map(activeServices.map((s) => [s.id, s]));

  if (typeof overrideId === 'string' && overrideId.trim().length > 0) {
    const trimmedOverride = overrideId.trim();
    const svc = activeById.get(trimmedOverride);
    if (!svc) {
      return {
        candidates: [],
        matchLevel: 'insufficient',
        margin: null,
        signals: ['override_not_found'],
        clarificationReason: null,
        overrideRejected: true,
      };
    }
    return {
      candidates: [
        {
          id: svc.id,
          name_bn: svc.name_bn,
          name_en: svc.name_en,
          score: 100,
          exactTitleMatch: true,
          matchedPhraseLen: svc.id.length,
          matchedDistinctiveTokens: 1,
          keywordHits: 0,
          signals: ['explicit_selection'],
        },
      ],
      matchLevel: 'high',
      margin: null,
      signals: ['explicit_selection'],
      clarificationReason: null,
      overrideRejected: false,
    };
  }

  const rawNorm = normalizeQuery(query);
  const q = expandQueryForMatching(query);
  if (!q) {
    return {
      candidates: [],
      matchLevel: 'insufficient',
      margin: null,
      signals: [],
      clarificationReason: null,
      overrideRejected: false,
    };
  }

  // If the citizen asks to correct personal identity fields (name / DOB / address / age)
  // without specifying WHICH document (Birth Registration vs NID vs Passport), ask for clarification
  // rather than letting a generic field token like "নাম" bias toward one service.
  const qForTokens = stripDateOfBirthFieldMentions(q);
  if (hasUnderspecifiedIdentityCorrectionIntent(qForTokens)) {
    const idCorrectionServices = activeServices.filter(
      (s) => s.category === 'birth_civil' || s.category === 'identity'
    );
    if (idCorrectionServices.length >= 2) {
      return {
        candidates: idCorrectionServices.map((svc) => ({
          id: svc.id,
          name_bn: svc.name_bn,
          name_en: svc.name_en,
          score: 10,
          exactTitleMatch: false,
          matchedPhraseLen: 0,
          matchedDistinctiveTokens: 0,
          keywordHits: 0,
          signals: ['underspecified_identity_correction'],
        })),
        matchLevel: 'ambiguous',
        margin: 0,
        signals: ['underspecified_identity_correction'],
        clarificationReason: 'underspecified_identity_correction',
        overrideRejected: false,
      };
    }
  }

  const queryTokens = Array.from(new Set(extractIntentTokens(qForTokens)));
  const candidates: ServiceCandidateScore[] = [];

  for (const svc of activeServices) {
    let score = 0;
    let exactTitleMatch = false;
    let matchedPhraseLen = 0;
    const signals: string[] = [];

    // 1. Direct ID match (highest confidence)
    const normalizedId = normalizeQuery(svc.id);
    const spacedId = normalizedId.replace(/-/g, ' ');
    if (matchesPhrase(q, normalizedId) || (spacedId.length >= 4 && matchesPhrase(q, spacedId))) {
      const len = Math.max(normalizedId.length, spacedId.length);
      score += 40 + len * 2;
      exactTitleMatch = true;
      matchedPhraseLen = Math.max(matchedPhraseLen, len);
      signals.push('exact_id');
    }

    // 2. Active repository title phrase matches
    const titleTerms = new Set(
      [svc.name_bn, svc.name_en, svc.short_title_bn, svc.short_title_en]
        .map((t) => normalizeQuery(t))
        .filter((t) => t.length >= 2)
    );
    let bestTitleLen = 0;
    for (const term of titleTerms) {
      if (matchesPhrase(q, term)) {
        exactTitleMatch = true;
        bestTitleLen = Math.max(bestTitleLen, term.length);
        matchedPhraseLen = Math.max(matchedPhraseLen, term.length);
      }
    }
    if (bestTitleLen > 0) {
      score += 20 + bestTitleLen * 2.5;
      signals.push('title_phrase');
    }

    // 3. Active repository keywords ONLY (record removals/additions take immediate effect)
    const uniqueKeywords = new Set(
      (svc.keywords ?? [])
        .map((k) => normalizeQuery(k))
        .filter((k) => k.length >= 2)
    );
    let keywordHits = 0;
    let bestKeywordLen = 0;
    let keywordTotalWeight = 0;
    for (const kw of uniqueKeywords) {
      if (!kw.includes(' ') && (INTENT_STOPWORDS.has(kw) || BROAD_SINGLE_WORD_TERMS.has(kw))) {
        continue;
      }
      if (matchesPhrase(q, kw)) {
        keywordHits += 1;
        bestKeywordLen = Math.max(bestKeywordLen, kw.length);
        matchedPhraseLen = Math.max(matchedPhraseLen, kw.length);
        const wordBonus = kw.includes(' ') ? 8 : 0;
        keywordTotalWeight += kw.length * 1.5 + wordBonus;
      }
    }
    if (keywordHits > 0) {
      score += Math.min(keywordTotalWeight, bestKeywordLen * 2 + 24);
      signals.push(`keyword_hits:${keywordHits}`);
    }

    // 4. Token overlap against active service metadata
    const metaTokens = new Set(
      extractTokens(
        [
          spacedId,
          svc.name_bn,
          svc.name_en,
          svc.short_title_bn,
          svc.short_title_en,
          ...(svc.keywords ?? []),
        ].join(' ')
      )
    );
    const allQueryTokens = Array.from(new Set(extractTokens(qForTokens)));

    let matchedDistinctiveTokens = 0;
    let matchedBroadTokens = 0;
    let matchedModifierTokens = 0;
    for (const token of allQueryTokens) {
      if (metaTokens.has(token)) {
        if (INTENT_STOPWORDS.has(token)) {
          matchedModifierTokens += 1;
        } else if (BROAD_SINGLE_WORD_TERMS.has(token)) {
          matchedBroadTokens += 1;
        } else if (token.length >= 3) {
          matchedDistinctiveTokens += 1;
          score += Math.min(token.length, 12) * 1.25;
        }
      }
    }

    const hasSpecificMatch = exactTitleMatch || keywordHits > 0 || matchedDistinctiveTokens > 0;
    if (!hasSpecificMatch) {
      continue;
    }

    if (matchedDistinctiveTokens > 0) {
      signals.push(`distinctive_tokens:${matchedDistinctiveTokens}`);
    }
    if (matchedBroadTokens > 0) {
      score += matchedBroadTokens * 2.5;
      signals.push(`domain_tokens:${matchedBroadTokens}`);
    }
    if (matchedModifierTokens > 0 && matchedDistinctiveTokens > 0) {
      score += matchedModifierTokens * 4;
      signals.push(`modifier_tokens:${matchedModifierTokens}`);
    }

    if (queryTokens.length > 0 && matchedDistinctiveTokens > 0) {
      const coverage = matchedDistinctiveTokens / queryTokens.length;
      score += coverage * 10;
    }

    if (
      !exactTitleMatch &&
      keywordHits === 0 &&
      matchedDistinctiveTokens === 1 &&
      queryTokens.every((t) => !metaTokens.has(t) || t.length < 5)
    ) {
      score -= 4;
    }

    if (score >= 4) {
      candidates.push({
        id: svc.id,
        name_bn: svc.name_bn,
        name_en: svc.name_en,
        score,
        exactTitleMatch,
        matchedPhraseLen,
        matchedDistinctiveTokens,
        keywordHits,
        signals,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.matchedDistinctiveTokens !== a.matchedDistinctiveTokens) {
      return b.matchedDistinctiveTokens - a.matchedDistinctiveTokens;
    }
    if (b.matchedPhraseLen !== a.matchedPhraseLen) return b.matchedPhraseLen - a.matchedPhraseLen;
    if (b.exactTitleMatch !== a.exactTitleMatch) return b.exactTitleMatch ? 1 : -1;
    return a.id.localeCompare(b.id);
  });

  if (candidates.length === 0) {
    // Check broad land domain correction ambiguity (e.g. "আমার জমির কাগজ ঠিক করতে হবে।")
    if (hasBroadLandCorrectionIntent(rawNorm, q)) {
      const landServices = activeServices.filter((s) => s.category === 'land');
      if (landServices.length > 0) {
        return {
          candidates: landServices.map((svc) => ({
            id: svc.id,
            name_bn: svc.name_bn,
            name_en: svc.name_en,
            score: 10,
            exactTitleMatch: false,
            matchedPhraseLen: 0,
            matchedDistinctiveTokens: 0,
            keywordHits: 0,
            signals: ['broad_land_domain'],
          })),
          matchLevel: 'ambiguous',
          margin: 0,
          signals: ['broad_land_domain'],
          clarificationReason: 'broad_land_domain',
          overrideRejected: false,
        };
      }
    }

    return {
      candidates: [],
      matchLevel: 'insufficient',
      margin: null,
      signals: [],
      clarificationReason: null,
      overrideRejected: false,
    };
  }

  const top = candidates[0];
  const second = candidates[1];
  const margin = second ? Number((top.score - second.score).toFixed(2)) : null;

  if (second) {
    // Explicit comparison / ordering question mentioning 2+ plausible services
    const comparison = isComparisonOrOrderingQuery(q);
    if (comparison && top.score >= 15 && second.score >= 15) {
      return {
        candidates: candidates.slice(0, 3),
        matchLevel: 'ambiguous',
        margin,
        signals: Array.from(new Set([...top.signals, 'multi_service_comparison'])),
        clarificationReason: 'multi_service_comparison',
        overrideRejected: false,
      };
    }

    // Narrow score margin between two substantive matches without clear dominance
    const closeMargin =
      margin !== null &&
      second.score >= 15 &&
      (second.exactTitleMatch || second.keywordHits > 0) &&
      margin <= Math.max(8, top.score * 0.2);

    if (closeMargin) {
      return {
        candidates: candidates.slice(0, 3),
        matchLevel: 'ambiguous',
        margin,
        signals: Array.from(new Set([...top.signals, 'close_score_margin'])),
        clarificationReason: 'close_score_ambiguity',
        overrideRejected: false,
      };
    }
  }

  const isHigh =
    top.exactTitleMatch ||
    (top.keywordHits > 0 && top.score >= 22) ||
    top.score >= 30;

  return {
    candidates,
    matchLevel: isHigh ? 'high' : 'moderate',
    margin,
    signals: top.signals,
    clarificationReason: null,
    overrideRejected: false,
  };
}

/**
 * Deterministically detects the best matching active service strictly from the
 * authoritative KnowledgeBaseSnapshot metadata.
 *
 * Returns `null` when evidence is insufficient OR when multiple services are
 * genuinely ambiguous (call `rankServiceCandidates` for multi-candidate details).
 */
export function detectServiceId(
  query: string,
  snapshot: KnowledgeBaseSnapshot,
  overrideId?: string
): string | null {
  const ranking = rankServiceCandidates(query, snapshot, overrideId);
  if (ranking.matchLevel === 'high' || ranking.matchLevel === 'moderate') {
    return ranking.candidates[0]?.id ?? null;
  }
  return null;
}

export function classifyGuidanceIntent(
  query: string,
  status: StructuredAssistantResponse['status']
): GuidanceIntent {
  if (status === 'unverified') return 'out_of_scope';
  if (status === 'needs_clarification') return 'clarification';
  const q = expandQueryForMatching(query);
  if (/(ফি|টাকা|খরচ|কত\s+সময়|সময়সীমা|\bfees?\b|\bcost\b|\bhow\s+much\b|\bprocessing\s+time\b|\bduration\b)/.test(q)) {
    return 'fees_time';
  }
  if (/(কাগজ|কাগজপত্র|ডকুমেন্ট|\bdocuments?\b|\bpapers?\b|\bchecklist\b)/.test(q)) {
    return 'documents';
  }
  if (/(যোগ্য|শর্ত|নিয়ম|পাব\s+কিনা|\beligib|\bqualif|\brules?\b|\bcriteria\b)/.test(q)) {
    return 'eligibility';
  }
  if (/(ধাপ|প্রক্রিয়া|কিভাবে|কীভাবে|পদ্ধতি|\bhow\s+to\b|\bsteps?\b|\bprocess\b|\bprocedure\b|\bapply\b)/.test(q)) {
    return 'procedure';
  }
  return 'service_info';
}

export function inferSlotsFromQuery(query: string, serviceId: string): Record<string, string | boolean> {
  const q = expandQueryForMatching(query);
  const inferred: Record<string, string | boolean> = {};

  if (serviceId === 'birth-reg-correction') {
    if (
      q.includes('আমার') ||
      q.includes('নিজের') ||
      q.includes('my own') ||
      q.includes('my birth') ||
      /\bmy\b.*\bbirth\b/.test(q) ||
      /\bself\b/.test(q)
    ) {
      inferred.is_own_record = true;
    } else if (
      q.includes('সন্তান') ||
      q.includes('বাচ্চা') ||
      q.includes('ছেলে') ||
      q.includes('মেয়ে') ||
      q.includes('child') ||
      q.includes('minor') ||
      q.includes('son') ||
      q.includes('daughter')
    ) {
      inferred.is_own_record = false;
    }
    if (q.includes('নাম') || /\bname\b/.test(q)) {
      inferred.correction_type = 'name';
    } else if (
      q.includes('জন্ম তারিখ') ||
      q.includes('বয়স') ||
      /\bdob\b/.test(q) ||
      q.includes('date of birth')
    ) {
      inferred.correction_type = 'dob';
    } else if (q.includes('পিতা') || q.includes('মাতা') || q.includes('বাবা') || q.includes('parent')) {
      inferred.correction_type = 'parent';
    }
    if (
      q.includes('অনলাইন') ||
      q.includes('১৭ ডিজিট') ||
      q.includes('17 digit') ||
      q.includes('17-digit') ||
      q.includes('online')
    ) {
      inferred.is_online = true;
    } else if (q.includes('হাতে লেখা') || q.includes('পুরোনো') || q.includes('handwritten')) {
      inferred.is_online = false;
    }
  }

  if (serviceId === 'nid-correction') {
    if (q.includes('বানান') || q.includes('spelling') || q.includes('ছোট ভুল') || q.includes('minor')) {
      inferred.correction_scope = 'spelling';
    } else if (
      q.includes('জন্ম তারিখ') ||
      q.includes('সম্পূর্ণ নাম') ||
      /\bdob\b/.test(q) ||
      q.includes('date of birth') ||
      q.includes('major') ||
      q.includes('বাবার নাম') ||
      q.includes('মায়ের নাম') ||
      q.includes('পিতার নাম') ||
      q.includes('parent')
    ) {
      inferred.correction_scope = 'major';
    }
  }

  if (serviceId === 'new-passport') {
    const has = (term: string) => q.includes(normalizeQuery(term));
    if (
      has('বাচ্চা') ||
      has('শিশু') ||
      has('অপ্রাপ্তবয়স্ক') ||
      q.includes('minor') ||
      q.includes('child') ||
      has('১৮ বছরের কম') ||
      q.includes('under 18')
    ) {
      inferred.age_group = 'minor';
    } else if (
      has('প্রাপ্তবয়স্ক') ||
      q.includes('adult') ||
      q.includes('১৮') ||
      q.includes('18+')
    ) {
      inferred.age_group = 'adult';
    }
  }

  return inferred;
}

function getRequiredFollowUps(
  serviceId: string,
  slots: Record<string, string | boolean>,
  serviceRules: EligibilityRule[]
): FollowUpQuestion[] {
  const missing: FollowUpQuestion[] = [];
  if (serviceRules.length === 0) {
    return missing;
  }

  if (serviceId === 'birth-reg-correction') {
    if (slots.is_own_record === undefined) {
      missing.push({
        slot: 'is_own_record',
        question_bn: 'এটি কি আপনার নিজের জন্ম নিবন্ধন?',
        question_en: 'Is this your own birth registration record?',
        options: [
          { value: 'true', label_bn: 'হ্যাঁ, আমার নিজের', label_en: 'Yes, my own' },
          { value: 'false', label_bn: 'না, সন্তান বা অন্যের', label_en: 'No, child or dependent' },
        ],
      });
    }
    if (slots.correction_type === undefined) {
      missing.push({
        slot: 'correction_type',
        question_bn: 'কোন তথ্যটি সংশোধন করতে চান?',
        question_en: 'Which information needs correction?',
        options: [
          { value: 'name', label_bn: 'নাম সংশোধন', label_en: 'Name correction' },
          { value: 'dob', label_bn: 'জন্ম তারিখ', label_en: 'Date of birth' },
          { value: 'parent', label_bn: 'পিতা-মাতার নাম', label_en: 'Parents name' },
        ],
      });
    }
    if (slots.is_online === undefined) {
      missing.push({
        slot: 'is_online',
        question_bn: 'জন্ম নিবন্ধনটি কি অনলাইনে (১৭ ডিজিট) আছে?',
        question_en: 'Is the birth registration available online (17 digits)?',
        options: [
          { value: 'true', label_bn: 'হ্যাঁ, অনলাইনে আছে', label_en: 'Yes, it is online' },
          { value: 'false', label_bn: 'না, হাতে লেখা', label_en: 'No, handwritten' },
          { value: 'unknown', label_bn: 'নিশ্চিত নই', label_en: 'Not sure' },
        ],
      });
    }
  } else if (
    serviceId === 'nid-correction' &&
    serviceRules.some((r) => 'correction_scope' in r.conditions) &&
    slots.correction_scope === undefined
  ) {
    missing.push({
      slot: 'correction_scope',
      question_bn: 'কোন ধরনের NID তথ্য সংশোধন করতে চান?',
      question_en: 'What type of NID correction do you need?',
      options: [
        { value: 'spelling', label_bn: 'বানান বা ছোট ভুল', label_en: 'Minor spelling fix' },
        { value: 'major', label_bn: 'জন্ম তারিখ / মৌলিক পরিবর্তন', label_en: 'Date of birth / major change' },
      ],
    });
  } else if (
    serviceId === 'new-passport' &&
    serviceRules.some((r) => 'age_group' in r.conditions) &&
    slots.age_group === undefined
  ) {
    missing.push({
      slot: 'age_group',
      question_bn: 'আবেদনকারীর বয়সসীমা কোনটি?',
      question_en: 'What is the applicant age group?',
      options: [
        { value: 'adult', label_bn: 'প্রাপ্তবয়স্ক (১৮+ বছর)', label_en: 'Adult (18+ years)' },
        { value: 'minor', label_bn: 'অপ্রাপ্তবয়স্ক (১৮ বছরের কম)', label_en: 'Minor (Under 18)' },
      ],
    });
  }

  return missing;
}

function normalizeSlotValue(val: string | boolean): string | boolean {
  if (val === 'true') return true;
  if (val === 'false') return false;
  return val;
}

function ruleMatches(rule: EligibilityRule, slots: Record<string, string | boolean>): boolean {
  const entries = Object.entries(rule.conditions);
  if (entries.length === 0) return true;
  for (const [k, expected] of entries) {
    if (slots[k] === undefined || slots[k] === 'unknown') return false;
    if (normalizeSlotValue(slots[k]) !== expected) return false;
  }
  return true;
}

function parseIsoDateUtcMs(dateStr: string | null | undefined): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T00:00:00.000Z`);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Evaluates authoritative service and source freshness without fabricating dates,
 * and flags conflicting verification states (e.g. verified service referencing
 * an outdated or pending source).
 */
export function evaluateFreshnessAndConflicts(
  service: GovernmentService,
  sources: OfficialSource[],
  referenceDate: Date = new Date()
): FreshnessAssessment {
  const notesBn: string[] = [];
  const notesEn: string[] = [];

  const serviceMs = parseIsoDateUtcMs(service.last_verified);
  const refUtcMs = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );

  let status: FreshnessAssessment['status'] = 'unknown';
  let ageDays: number | null = null;

  if (serviceMs === null) {
    notesBn.push('এই সেবার সর্বশেষ যাচাইকৃত তারিখ পাওয়া যায়নি।');
    notesEn.push('No valid last-verified date is recorded for this service.');
  } else {
    ageDays = Math.max(0, Math.floor((refUtcMs - serviceMs) / 86_400_000));
    if (ageDays > 180) {
      status = 'stale';
      notesBn.push(`এই তথ্যটি ${ageDays} দিন আগে যাচাই করা হয়েছে; আবেদনের আগে অফিসিয়াল পোর্টাল দেখে নিন।`);
      notesEn.push(`This record was last verified ${ageDays} days ago; confirm current rules on the official portal.`);
    } else if (ageDays > 90) {
      status = 'aging';
      notesBn.push(`এই তথ্যটি ${ageDays} দিন আগে যাচাই করা হয়েছে; সাম্প্রতিক পরিবর্তনের জন্য অফিসিয়াল উৎস যাচাই করুন।`);
      notesEn.push(`This record was last verified ${ageDays} days ago; check the official source for recent updates.`);
    } else {
      status = 'fresh';
    }
  }

  const outdatedSources = sources.filter((s) => s.status === 'outdated');
  const pendingSources = sources.filter((s) => s.status === 'pending');
  const sourceConflicts =
    outdatedSources.length > 0 ||
    (service.verification_status === 'verified' && pendingSources.length > 0);

  if (outdatedSources.length > 0) {
    notesBn.push(
      `সতর্কতা: সংযুক্ত ${outdatedSources.length}টি সরকারি উৎস "মেয়াদোত্তীর্ণ/পুরোনো" (outdated) হিসেবে চিহ্নিত।`
    );
    notesEn.push(
      `Caution: ${outdatedSources.length} linked official source(s) are marked outdated.`
    );
  } else if (service.verification_status === 'verified' && pendingSources.length > 0) {
    notesBn.push(
      `সতর্কতা: সেবাটি যাচাইকৃত হলেও সংযুক্ত ${pendingSources.length}টি উৎস এখনো যাচাই সাপেক্ষ (pending)।`
    );
    notesEn.push(
      `Caution: Service is marked verified, but ${pendingSources.length} linked source(s) remain pending verification.`
    );
  }

  for (const src of sources) {
    const sMs = parseIsoDateUtcMs(src.last_verified);
    if (sMs !== null) {
      const sAge = Math.max(0, Math.floor((refUtcMs - sMs) / 86_400_000));
      if (sAge > 180) {
        if (status === 'fresh') status = 'aging';
        notesBn.push(`উৎস "${src.title_bn}" ${sAge} দিন আগে যাচাইকৃত।`);
        notesEn.push(`Source "${src.title_en}" was last verified ${sAge} days ago.`);
      }
    }
  }

  return {
    status,
    last_verified: serviceMs !== null ? service.last_verified : null,
    age_days: ageDays,
    source_conflicts: sourceConflicts,
    notes_bn: notesBn,
    notes_en: notesEn,
  };
}

function buildMissingInformation(
  service: GovernmentService,
  officeExists: boolean,
  sourcesCount: number,
  docsCount: number,
  stepsCount: number,
  matchedRulesCount: number
): MissingInformationItem[] {
  const missing: MissingInformationItem[] = [];
  if (service.fees.status !== 'verified') {
    missing.push({
      field: 'fees',
      message_bn: 'নির্দিষ্ট সরকারি ফি এখনো চূড়ান্তভাবে যাচাইকৃত নয়; আবেদনের আগে অফিসিয়াল পোর্টাল দেখুন।',
      message_en: 'Exact official fee is pending verification; confirm directly on the official portal.',
    });
  }
  if (service.processing_time.status !== 'verified') {
    missing.push({
      field: 'processing_time',
      message_bn: 'প্রকৃত প্রক্রিয়াকরণ সময়সীমা এখনো নিশ্চিত নয় বা কার্যালয়ভেদে ভিন্ন হতে পারে।',
      message_en: 'Exact processing timeline is unverified or varies by office.',
    });
  }
  if (matchedRulesCount === 0) {
    missing.push({
      field: 'eligibility_rules',
      message_bn: 'এই পরিস্থিতির জন্য শর্তসাপেক্ষ নিয়ম পাওয়া যায়নি; সাধারণ যোগ্যতার সারাংশ দেখানো হয়েছে।',
      message_en: 'No conditional rule matched this exact case; general eligibility summary is shown.',
    });
  }
  if (docsCount === 0) {
    missing.push({
      field: 'documents',
      message_bn: 'প্রয়োজনীয় কাগজপত্রের বিস্তারিত তালিকা জ্ঞানকোষে এখনো যুক্ত হয়নি।',
      message_en: 'Detailed document checklist is not yet recorded in the knowledge base.',
    });
  }
  if (stepsCount === 0) {
    missing.push({
      field: 'steps',
      message_bn: 'ধাপে ধাপে আবেদন প্রক্রিয়া এখনো জ্ঞানকোষে যুক্ত হয়নি।',
      message_en: 'Step-by-step application workflow is not yet recorded in the knowledge base.',
    });
  }
  if (!officeExists) {
    missing.push({
      field: 'office',
      message_bn: 'দায়িত্বপ্রাপ্ত অফিসের তথ্য পাওয়া যায়নি।',
      message_en: 'Responsible office metadata is missing.',
    });
  }
  if (sourcesCount === 0) {
    missing.push({
      field: 'sources',
      message_bn: 'কোনো সংযুক্ত অফিসিয়াল উৎস রেকর্ড পাওয়া যায়নি।',
      message_en: 'No linked official source records were found.',
    });
  }
  return missing;
}

function buildClarificationCandidates(
  ranking: ServiceRankingResult
): AmbiguousCandidate[] {
  return ranking.candidates.map((c) => ({
    id: c.id,
    name_bn: c.name_bn,
    name_en: c.name_en,
    reason_bn:
      ranking.clarificationReason === 'broad_land_domain'
        ? 'বর্তমান জ্ঞানকোষে থাকা ভূমি সেবা'
        : ranking.clarificationReason === 'underspecified_identity_correction'
          ? 'তথ্য সংশোধনের সম্ভাব্য সরকারি সেবা'
          : 'আপনার প্রশ্নের সাথে আংশিকভাবে মিলেছে',
    reason_en:
      ranking.clarificationReason === 'broad_land_domain'
        ? 'Available land service in the current knowledge base'
        : ranking.clarificationReason === 'underspecified_identity_correction'
          ? 'Likely identity/civil record correction service'
          : 'Partially matches your query',
  }));
}

export function evaluateRuleEngine(
  input: ReasoningInput,
  snapshot: KnowledgeBaseSnapshot
): {
  response: StructuredAssistantResponse;
  service: GovernmentService | null;
  matchedRules: EligibilityRule[];
  knowledgeContextText: string;
} {
  const lang = input.language;
  const ranking = rankServiceCandidates(input.query, snapshot, input.serviceOverrideId);

  // Ambiguous / broad-domain request -> ask concise clarification question rather than guessing
  if (ranking.matchLevel === 'ambiguous' && ranking.candidates.length > 0) {
    const ambiguousCandidates = buildClarificationCandidates(ranking);
    const candidateNames = ambiguousCandidates
      .map((c) => (lang === 'bn' ? c.name_bn : c.name_en))
      .join(lang === 'bn' ? ' নাকি ' : ' or ');

    let clarificationSummary: string;
    let nextAction: string;
    if (ranking.clarificationReason === 'broad_land_domain') {
      clarificationSummary =
        lang === 'bn'
          ? 'আপনি জমির কোন ধরনের কাগজ বা সেবা ঠিক করতে চান? (যেমন: ই-নামজারি, খতিয়ান হালনাগাদ, দলিল সংশোধন নাকি ভূমি উন্নয়ন কর?)'
          : 'Which specific land service or document do you need to fix (e.g., e-mutation, khatian update, deed correction, or land development tax)?';
      nextAction =
        lang === 'bn'
          ? 'বর্তমান জ্ঞানকোষে ভূমি সেবাগুলোর মধ্যে নিচের সেবাটি রয়েছে। আপনার প্রয়োজনীয় সেবাটি নির্বাচন করুন অথবা আরও নির্দিষ্ট করে লিখুন।'
          : 'Below is the land service currently available in the knowledge base. Select it or specify your exact land issue.';
    } else if (ranking.clarificationReason === 'underspecified_identity_correction') {
      clarificationSummary =
        lang === 'bn'
          ? 'আপনি কোন নথিতে নাম বা জন্ম তারিখ সংশোধন করতে চান — জন্ম নিবন্ধন নাকি জাতীয় পরিচয়পত্র (NID)?'
          : 'Which record do you need to correct — Birth Registration or National ID (NID)?';
      nextAction =
        lang === 'bn'
          ? 'সঠিক নিয়ম ও কাগজপত্রের তালিকা পেতে নিচের যেকোনো একটি সেবা নির্বাচন করুন।'
          : 'Select one of the services below to see the exact rules and required documents.';
    } else if (ranking.clarificationReason === 'multi_service_comparison') {
      clarificationSummary =
        lang === 'bn'
          ? `আপনার প্রশ্নে একাধিক সেবা (${candidateNames}) উল্লেখ করা হয়েছে। কোন সেবাটির নিয়ম ও প্রক্রিয়া আগে দেখতে চান?`
          : `Your question mentions multiple services (${candidateNames}). Which service would you like to review first?`;
      nextAction =
        lang === 'bn'
          ? 'একটি সেবা নির্বাচন করুন; প্রয়োজনে পরবর্তী ধাপে সম্পর্কিত অন্য সেবাটিও দেখতে পারবেন।'
          : 'Choose one service to start; you can inspect the other related service right after.';
    } else {
      clarificationSummary =
        lang === 'bn'
          ? `আপনার প্রশ্নের সাথে একাধিক সেবা (${candidateNames}) কাছাকাছি মিলছে। অনুগ্রহ করে নির্দিষ্ট সেবাটি বেছে নিন।`
          : `Your query matches multiple services closely (${candidateNames}). Please select the specific service you meant.`;
      nextAction =
        lang === 'bn'
          ? 'ভুল তথ্য এড়াতে নিচের তালিকা থেকে সঠিক সেবাটি নির্বাচন করুন।'
          : 'Pick the intended service below to avoid incorrect guidance.';
    }

    const trace: ReasoningTraceItem[] = [
      {
        type: 'clarification',
        label_bn: 'অস্পষ্টতা শনাক্তকরণ',
        label_en: 'Ambiguity Detected',
        detail_bn: `${ambiguousCandidates.length}টি সম্ভাব্য সেবা পাওয়া গেছে (${ranking.clarificationReason}); অনুমান না করে স্পষ্টীকরণ চাওয়া হচ্ছে।`,
        detail_en: `Detected ${ambiguousCandidates.length} plausible candidate(s) (${ranking.clarificationReason}); requesting clarification instead of guessing.`,
      },
      {
        type: 'grounding',
        label_bn: 'উৎস সীমা (Zero Hallucination)',
        label_en: 'Grounding Guard',
        detail_bn: 'নিশ্চিত সেবা শনাক্ত না হওয়া পর্যন্ত কোনো ফি, নিয়ম বা কাগজপত্র দেখানো হচ্ছে না।',
        detail_en: 'Withheld rules, fees, and documents until the target service is clarified.',
      },
    ];

    return {
      service: null,
      matchedRules: [],
      knowledgeContextText: 'Ambiguous query requiring user clarification before retrieving service rules.',
      response: {
        status: 'needs_clarification',
        detected_service_id: null,
        detected_service_name_bn: null,
        detected_service_name_en: null,
        summary: clarificationSummary,
        guidance_intent: 'clarification',
        match_quality: {
          level: 'ambiguous',
          basis_bn: 'একাধিক সম্ভাব্য সেবা বা বিস্তৃত বিষয় থাকায় নিশ্চিতভাবে একটি সেবা বাছা যায়নি।',
          basis_en: 'Multiple plausible services or a broad domain prevented a single confident selection.',
          ...(ranking.margin !== null ? { margin: ranking.margin } : {}),
          signals: ranking.signals,
        },
        ambiguous_candidates: ambiguousCandidates,
        follow_up_questions: [],
        eligibility_rules: [],
        required_documents: [],
        application_steps: [],
        fees_and_time: {
          fees_text: lang === 'bn' ? 'সেবা নিশ্চিত হওয়ার পর প্রযোজ্য ফি তথ্য দেখানো হবে।' : 'Fee details will appear once the service is confirmed.',
          fees_status: 'unknown',
          processing_time_text: lang === 'bn' ? 'সেবা নিশ্চিত হওয়ার পর সময়সীমা দেখানো হবে।' : 'Timeline details will appear once the service is confirmed.',
          processing_time_status: 'unknown',
        },
        office_info: null,
        official_links: [],
        sources: [],
        last_verified: null,
        verification_status: 'unverified',
        next_action: nextAction,
        related_services: ambiguousCandidates.map((c) => ({
          id: c.id,
          name_bn: c.name_bn,
          name_en: c.name_en,
        })),
        reasoning_trace: trace,
        generated_with: 'rule_engine',
      },
    };
  }

  const serviceId =
    ranking.matchLevel === 'high' || ranking.matchLevel === 'moderate'
      ? ranking.candidates[0]?.id ?? null
      : null;

  if (!serviceId) {
    const trace: ReasoningTraceItem[] = [
      {
        type: 'intent',
        label_bn: 'অভিপ্রায় বিশ্লেষণ',
        label_en: 'Intent Detection',
        detail_bn: 'প্রশ্নের সাথে সরাসরি কোনো যাচাইকৃত সরকারি সেবার মিল পাওয়া যায়নি।',
        detail_en: 'No verified government service directly matched this query.',
      },
      {
        type: 'grounding',
        label_bn: 'উৎস সীমা (Zero Hallucination)',
        label_en: 'Grounding Guard',
        detail_bn: 'যাচাইকৃত জ্ঞানকোষের বাইরে অনুমাননির্ভর উত্তর দেওয়া বন্ধ রাখা হয়েছে।',
        detail_en: 'Prevented fabricated answer outside the verified knowledge base.',
      },
    ];

    return {
      service: null,
      matchedRules: [],
      knowledgeContextText: 'No matching verified government service found in the Knowledge Base.',
      response: {
        status: 'unverified',
        detected_service_id: null,
        detected_service_name_bn: null,
        detected_service_name_en: null,
        summary:
          lang === 'bn'
            ? 'এই তথ্যটি যাচাই করা যায়নি। আপনার প্রশ্নের সাথে বর্তমান যাচাইকৃত জ্ঞানকোষের কোনো নির্দিষ্ট সেবার সরাসরি মিল পাওয়া যায়নি।'
            : 'This information could not be verified. Your query did not match a specific verified service in the current knowledge base.',
        guidance_intent: 'out_of_scope',
        match_quality: {
          level: 'insufficient',
          basis_bn: 'বর্তমান যাচাইকৃত জ্ঞানকোষে এই প্রশ্নের জন্য পর্যাপ্ত মিল পাওয়া যায়নি।',
          basis_en: 'Insufficient evidence in the current verified knowledge base for this query.',
          signals: ranking.signals,
        },
        follow_up_questions: [],
        eligibility_rules: [],
        required_documents: [],
        application_steps: [],
        fees_and_time: {
          fees_text: lang === 'bn' ? 'এই তথ্যটি যাচাই করা যায়নি।' : 'Not verified.',
          fees_status: 'unknown',
          processing_time_text: lang === 'bn' ? 'এই তথ্যটি যাচাই করা যায়নি।' : 'Not verified.',
          processing_time_status: 'unknown',
        },
        office_info: null,
        official_links: [
          {
            label: lang === 'bn' ? 'বাংলাদেশ জাতীয় তথ্য বাতায়ন' : 'Bangladesh National Portal',
            url: 'https://bangladesh.gov.bd/',
          },
        ],
        sources: [],
        last_verified: null,
        verification_status: 'unverified',
        next_action:
          lang === 'bn'
            ? 'অনুগ্রহ করে নিচের তালিকাভুক্ত যেকোনো একটি সেবা নির্বাচন করুন অথবা সেবার নাম উল্লেখ করে পুনরায় জিজ্ঞাসা করুন।'
            : 'Please select one of the available services below or ask again mentioning the service name.',
        related_services: snapshot.services.slice(0, 4).map((s) => ({
          id: s.id,
          name_bn: s.name_bn,
          name_en: s.name_en,
        })),
        missing_information: [
          {
            field: 'service_coverage',
            message_bn: 'এই সেবাটি এখনো CivicGuide BD-এর যাচাইকৃত জ্ঞানকোষে যুক্ত হয়নি।',
            message_en: 'This service is not yet covered in the verified CivicGuide BD knowledge base.',
          },
        ],
        reasoning_trace: trace,
        generated_with: 'rule_engine',
      },
    };
  }

  const service = snapshot.services.find((s) => s.id === serviceId) || null;
  if (!service) {
    throw new Error('Service lookup invariant failed.');
  }

  const inferredSlots = inferSlotsFromQuery(input.query, service.id);
  const mergedSlots: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(inferredSlots)) {
    mergedSlots[k] = normalizeSlotValue(v);
  }
  if (input.slots) {
    for (const [k, v] of Object.entries(input.slots)) {
      mergedSlots[k] = normalizeSlotValue(v);
    }
  }

  const office = snapshot.offices.find((o) => o.id === service.office_id) || null;
  const sources = snapshot.sources.filter((src) => service.source_ids.includes(src.id));
  const steps = snapshot.steps
    .filter((st) => st.service_id === service.id)
    .sort((a, b) => a.step_number - b.step_number);

  const serviceRules = snapshot.rules
    .filter((r) => r.service_id === service.id)
    .sort((a, b) => b.priority - a.priority);

  const followUps = !input.slots?.__force_resolve
    ? getRequiredFollowUps(service.id, mergedSlots, serviceRules)
    : [];

  const matchedRules = serviceRules.filter((r) => ruleMatches(r, mergedSlots));

  const docIds = new Set<string>(service.required_document_ids);
  for (const rule of matchedRules) {
    for (const id of rule.required_document_ids) {
      docIds.add(id);
    }
  }
  const docs = snapshot.documents.filter((d) => docIds.has(d.id));

  const freshness = evaluateFreshnessAndConflicts(service, sources, input.referenceDate);
  const missingInfo = buildMissingInformation(
    service,
    Boolean(office),
    sources.length,
    docs.length,
    steps.length,
    matchedRules.length
  );

  const matchQuality: MatchQuality = {
    level: ranking.matchLevel,
    basis_bn:
      ranking.matchLevel === 'high'
        ? 'সেবার শিরোনাম বা মূল কীওয়ার্ডের সাথে সরাসরি শক্তিশালী মিল পাওয়া গেছে।'
        : 'প্রশ্নের প্রাসঙ্গিক শব্দের ভিত্তিতে সম্ভাব্য সেবাটি শনাক্ত করা হয়েছে।',
    basis_en:
      ranking.matchLevel === 'high'
        ? 'Strong direct match against authoritative service title or keywords.'
        : 'Moderate match based on relevant terms in the active service metadata.',
    ...(ranking.margin !== null ? { margin: ranking.margin } : {}),
    signals: ranking.signals,
  };

  const status: StructuredAssistantResponse['status'] =
    followUps.length > 0 ? 'needs_followup' : 'resolved';
  const guidanceIntent = classifyGuidanceIntent(input.query, status);

  const trace: ReasoningTraceItem[] = [
    {
      type: 'intent',
      label_bn: 'অভিপ্রায় শনাক্তকরণ',
      label_en: 'Intent Identified',
      detail_bn: `প্রশ্ন থেকে "${service.name_bn}" সেবাটি শনাক্ত করা হয়েছে (ম্যাচ মান: ${ranking.matchLevel}, উদ্দেশ্য: ${guidanceIntent})।`,
      detail_en: `Identified "${service.name_en}" (match quality: ${ranking.matchLevel}, intent: ${guidanceIntent}).`,
    },
    {
      type: 'ontology',
      label_bn: 'অনটোলজি সংযোগ',
      label_en: 'Ontology Graph Traversal',
      detail_bn: `${service.short_title_bn} → handled_by → ${office?.name_bn ?? 'সংশ্লিষ্ট অফিস'} → references → ${sources.length}টি সরকারি উৎস।`,
      detail_en: `${service.short_title_en} → handled_by → ${office?.name_en ?? 'Office'} → references → ${sources.length} official sources.`,
    },
  ];

  if (followUps.length > 0) {
    trace.push({
      type: 'default_reasoning',
      label_bn: 'ডিফল্ট রিজনিং (তথ্য অসম্পূর্ণ)',
      label_en: 'Default Reasoning (Incomplete Context)',
      detail_bn: `সঠিক নিয়ম নির্ধারণের আগে ${followUps.length}টি অতিরিক্ত তথ্য চাওয়া হচ্ছে।`,
      detail_en: `Requesting ${followUps.length} clarifying fact(s) before asserting conditional rules.`,
    });
  } else {
    for (const r of matchedRules) {
      trace.push({
        type: 'rule',
        label_bn: `নিয়ম প্রয়োগ (${r.code})`,
        label_en: `Rule Fired (${r.code})`,
        detail_bn: `${r.condition_expression} → ${r.title_bn}`,
        detail_en: `${r.condition_expression} → ${r.title_en}`,
      });
    }
  }

  trace.push({
    type: 'freshness',
    label_bn: 'তথ্যের হালনাগাদ ও সামঞ্জস্য',
    label_en: 'Freshness & Conflict Check',
    detail_bn: `অবস্থা: ${freshness.status}${freshness.source_conflicts ? ' (উৎসে অমিল পাওয়া গেছে)' : ''}।`,
    detail_en: `Freshness: ${freshness.status}${freshness.source_conflicts ? ' (source status conflict detected)' : ''}.`,
  });

  trace.push({
    type: 'grounding',
    label_bn: 'উৎস যাচাইকরণ',
    label_en: 'Source Grounding',
    detail_bn: `সর্বশেষ যাচাইকৃত তারিখ: ${service.last_verified} (${service.verification_status === 'verified' ? 'যাচাইকৃত' : 'যাচাই সাপেক্ষ'})।`,
    detail_en: `Last verified: ${service.last_verified} (${service.verification_status}).`,
  });

  const nextAction =
    matchedRules.length > 0
      ? lang === 'bn'
        ? matchedRules[0].recommended_next_action_bn
        : matchedRules[0].recommended_next_action_en
      : lang === 'bn'
        ? `সর্বশেষ নিয়ম ও আবেদনের জন্য সরাসরি অফিসিয়াল পোর্টাল (${service.official_url}) দেখুন।`
        : `Visit the official portal (${service.official_url}) to verify current details and submit your application.`;

  // Bilingual-aware authoritative context for Gemini RAG synthesis
  const knowledgeContextText = JSON.stringify(
    {
      language: lang,
      guidance_intent: guidanceIntent,
      service: {
        id: service.id,
        name: lang === 'bn' ? service.name_bn : service.name_en,
        description: lang === 'bn' ? service.description_bn : service.description_en,
        official_url: service.official_url,
        last_verified: service.last_verified,
        verification_status: service.verification_status,
        verification_note:
          lang === 'bn' ? service.verification_note_bn : service.verification_note_en,
        fees: {
          status: service.fees.status,
          summary: lang === 'bn' ? service.fees.summary_bn : service.fees.summary_en,
        },
        processing_time: {
          status: service.processing_time.status,
          summary:
            lang === 'bn'
              ? service.processing_time.summary_bn
              : service.processing_time.summary_en,
        },
        eligibility_summary:
          lang === 'bn' ? service.eligibility_summary_bn : service.eligibility_summary_en,
      },
      matched_rules: matchedRules.map((r) => ({
        code: r.code,
        title: lang === 'bn' ? r.title_bn : r.title_en,
        applies_to: lang === 'bn' ? r.applies_to_bn : r.applies_to_en,
        outcome: lang === 'bn' ? r.outcome_bn : r.outcome_en,
        recommended_next_action:
          lang === 'bn' ? r.recommended_next_action_bn : r.recommended_next_action_en,
        condition: r.condition_expression,
      })),
      documents: docs.map((d) => ({
        name: lang === 'bn' ? d.name_bn : d.name_en,
        notes: lang === 'bn' ? d.notes_bn : d.notes_en,
        mandatory: d.mandatory,
      })),
      steps: steps.map((s) => ({
        step_number: s.step_number,
        title: lang === 'bn' ? s.title_bn : s.title_en,
        description: lang === 'bn' ? s.description_bn : s.description_en,
        channel: s.channel,
      })),
      office: office
        ? {
            name: lang === 'bn' ? office.name_bn : office.name_en,
            jurisdiction: lang === 'bn' ? office.jurisdiction_bn : office.jurisdiction_en,
            website_url: office.website_url,
            helpline: office.helpline,
          }
        : null,
      sources: sources.map((s) => ({
        title: lang === 'bn' ? s.title_bn : s.title_en,
        authority: lang === 'bn' ? s.authority_bn : s.authority_en,
        url: s.url,
        last_verified: s.last_verified,
        status: s.status,
      })),
      freshness: {
        status: freshness.status,
        age_days: freshness.age_days,
        source_conflicts: freshness.source_conflicts,
        notes: lang === 'bn' ? freshness.notes_bn : freshness.notes_en,
      },
      missing_information: missingInfo.map((m) => ({
        field: m.field,
        message: lang === 'bn' ? m.message_bn : m.message_en,
      })),
      slots_provided: mergedSlots,
    },
    null,
    2
  );

  const followUpIntro =
    followUps.length > 0
      ? lang === 'bn'
        ? `আপনার "${service.name_bn}" অনুরোধটি বোঝা গেছে। সঠিক নিয়ম নির্ধারণের জন্য নিচের তথ্যগুলো নির্বাচন করুন।`
        : `I understood your request regarding "${service.name_en}". Please confirm a few details below so I can apply the exact rules.`
      : undefined;

  const caveatParts: string[] = [];
  if (service.verification_status !== 'verified') {
    const note = lang === 'bn' ? service.verification_note_bn : service.verification_note_en;
    if (note) caveatParts.push(note);
  }
  const freshnessNotes = lang === 'bn' ? freshness.notes_bn : freshness.notes_en;
  if (freshness.source_conflicts || freshness.status === 'stale') {
    caveatParts.push(...freshnessNotes);
  }

  const response: StructuredAssistantResponse = {
    status,
    detected_service_id: service.id,
    detected_service_name_bn: service.name_bn,
    detected_service_name_en: service.name_en,
    summary:
      followUps.length > 0
        ? followUpIntro!
        : lang === 'bn'
          ? `"${service.name_bn}" সংক্রান্ত যাচাইকৃত নিয়ম, প্রয়োজনীয় কাগজপত্র এবং আবেদন প্রক্রিয়া নিচে দেওয়া হলো।`
          : `Below are the verified rules, required documents, and application steps for "${service.name_en}".`,
    guidance_intent: guidanceIntent,
    match_quality: matchQuality,
    follow_up_intro: followUpIntro,
    follow_up_questions: followUps,
    eligibility_rules:
      matchedRules.length > 0
        ? matchedRules.map((r) => (lang === 'bn' ? `${r.code}: ${r.outcome_bn}` : `${r.code}: ${r.outcome_en}`))
        : lang === 'bn'
          ? service.eligibility_summary_bn
          : service.eligibility_summary_en,
    required_documents: docs.map((d) => ({
      id: d.id,
      name: lang === 'bn' ? d.name_bn : d.name_en,
      notes: lang === 'bn' ? d.notes_bn : d.notes_en,
      mandatory: d.mandatory,
    })),
    application_steps: steps.map((s) => ({
      step_number: s.step_number,
      title: lang === 'bn' ? s.title_bn : s.title_en,
      description: lang === 'bn' ? s.description_bn : s.description_en,
      channel: s.channel,
    })),
    fees_and_time: {
      fees_text: lang === 'bn' ? service.fees.summary_bn : service.fees.summary_en,
      fees_status: service.fees.status,
      processing_time_text:
        lang === 'bn' ? service.processing_time.summary_bn : service.processing_time.summary_en,
      processing_time_status: service.processing_time.status,
    },
    office_info: office
      ? {
          name: lang === 'bn' ? office.name_bn : office.name_en,
          jurisdiction: lang === 'bn' ? office.jurisdiction_bn : office.jurisdiction_en,
          website_url: office.website_url,
          helpline: office.helpline,
        }
      : null,
    official_links: [
      {
        label: lang === 'bn' ? `${service.short_title_bn} অফিসিয়াল পোর্টাল` : `${service.short_title_en} Official Portal`,
        url: service.official_url,
      },
      ...sources
        .filter((src) => src.url !== service.official_url)
        .map((src) => ({
          label: lang === 'bn' ? src.title_bn : src.title_en,
          url: src.url,
        })),
    ],
    sources: sources.map((src) => ({
      title: lang === 'bn' ? src.title_bn : src.title_en,
      authority: lang === 'bn' ? src.authority_bn : src.authority_en,
      url: src.url,
      last_verified: src.last_verified,
      status: src.status,
    })),
    last_verified: service.last_verified,
    verification_status: service.verification_status,
    next_action: nextAction,
    related_services: snapshot.services
      .filter((s) => service.related_service_ids.includes(s.id))
      .map((s) => ({
        id: s.id,
        name_bn: s.name_bn,
        name_en: s.name_en,
      })),
    reasoning_trace: trace,
    caveat: caveatParts.length > 0 ? caveatParts.join(' ') : undefined,
    evidence_used: {
      service_id: service.id,
      rule_codes: matchedRules.map((r) => r.code),
      document_ids: docs.map((d) => d.id),
      step_numbers: steps.map((s) => s.step_number),
      source_ids: sources.map((s) => s.id),
    },
    freshness,
    missing_information: missingInfo,
    generated_with: 'rule_engine',
  };

  return { response, service, matchedRules, knowledgeContextText };
}
