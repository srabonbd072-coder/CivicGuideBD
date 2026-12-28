import type { VerificationStatus } from '../shared/types.ts';

export interface NumericGroundingResult {
  ok: boolean;
  violations: string[];
}

const BN_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

function toAsciiDigits(text: string): string {
  return text.replace(/[০-৯]/g, (d) => BN_DIGIT_MAP[d] ?? d);
}

function extractNumericTokens(text: string): Set<string> {
  const normalized = toAsciiDigits(text);
  const matches = normalized.match(/\d+(?:[.,]\d+)?/g) ?? [];
  const nums = new Set<string>();
  for (const m of matches) {
    nums.add(m.replace(/,/g, ''));
  }
  return nums;
}

const FEE_CLAIM_PATTERNS = [
  /৳\s*([\d০-৯]+(?:[,.,][\d০-৯]+)?)/g,
  /\b(?:tk|bdt|taka)\.?\s*([\d০-৯]+(?:[,.,][\d০-৯]+)?)/gi,
  /([\d০-৯]+(?:[,.,][\d০-৯]+)?)\s*(?:টাকা|taka|bdt|tk)(?=$|[\s,।.;:!?()[\]{}"'/-])/gi,
];

const DURATION_CLAIM_PATTERNS = [
  /([\d০-৯]+(?:\s*[-–—]\s*[\d০-৯]+)?)\s*(?:কর্মদিবস|দিন|দিনের|সপ্তাহ|মাস|working\s+days?|business\s+days?|days?|weeks?|months?)(?=$|[\s,।.;:!?()[\]{}"'/-])/gi,
];

/**
 * Deterministic post-generation grounding guard for numeric claims.
 *
 * When the authoritative Knowledge Base marks `fees` or `processing_time` as
 * `pending` or `unknown`, any concrete taka amount or processing-day duration
 * synthesized by the LLM that does NOT already appear in the retrieved
 * `knowledgeContextText` is rejected so the server can fall back safely to the
 * deterministic rule-engine wording.
 */
export function verifyGeneratedNumericClaims(
  texts: string[],
  options: {
    knowledgeContextText: string;
    feesStatus: VerificationStatus | 'unknown';
    processingTimeStatus: VerificationStatus | 'unknown';
  }
): NumericGroundingResult {
  const combined = texts.filter((t) => typeof t === 'string' && t.trim().length > 0).join('\n');
  if (!combined) {
    return { ok: true, violations: [] };
  }

  const allowedNums = extractNumericTokens(options.knowledgeContextText);
  const violations: string[] = [];

  if (options.feesStatus !== 'verified') {
    for (const pattern of FEE_CLAIM_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(combined)) !== null) {
        const rawNum = toAsciiDigits(match[1] ?? '').replace(/,/g, '');
        if (rawNum && !allowedNums.has(rawNum)) {
          violations.push(`ungrounded_fee:${match[0].trim()}`);
        }
      }
    }
  }

  if (options.processingTimeStatus !== 'verified') {
    for (const pattern of DURATION_CLAIM_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(combined)) !== null) {
        const rawRange = toAsciiDigits(match[1] ?? '');
        const parts = rawRange.match(/\d+/g) ?? [];
        const hasUngrounded = parts.some((p) => !allowedNums.has(p));
        if (hasUngrounded) {
          violations.push(`ungrounded_duration:${match[0].trim()}`);
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations: Array.from(new Set(violations)),
  };
}
