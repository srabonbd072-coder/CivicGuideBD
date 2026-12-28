export type PiiCategory =
  | 'nid_or_brn'
  | 'phone'
  | 'passport'
  | 'email'
  | 'otp_or_pin'
  | 'tin'
  | 'contextual_id'
  | 'address'
  | 'name';

export interface PiiRedactionResult {
  /** Safe redacted text suitable for LLM prompts, storage, and UI display. */
  sanitizedText: string;
  /** True when at least one high-confidence sensitive span was masked. */
  redacted: boolean;
  /** Unique categories masked in this input (never contains raw values). */
  categories: PiiCategory[];
  /** Count of masked spans. */
  redactedCount: number;
  /** Count of ambiguous numeric/text fragments flagged without destroying valid queries. */
  ambiguousCount: number;
  /** True if protection failed unexpectedly or input exceeded safe bounds (fail closed). */
  blocked: boolean;
  /** Non-PII reason code when blocked. */
  blockReason?: 'DETECTION_FAILED' | 'INPUT_OVERSIZED' | 'INVALID_INPUT';
}

export interface PiiPrivacyNotice {
  redacted: boolean;
  blocked: boolean;
  categories: PiiCategory[];
  ambiguousCount: number;
  message_bn: string;
  message_en: string;
}

export const MAX_PII_INPUT_LENGTH = 8000;

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';
const FULLWIDTH_DIGITS = '０１２３４５６７８９';
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EXT_ARABIC_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ZERO_WIDTH_CHARS = new Set(['\u00AD', '\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF']);

interface NormalizedMatchView {
  /** Zero-width stripped, ASCII-digit-normalized string for detection only. */
  ascii: string;
  /** Zero-width stripped original-script string for Bangla/English text regexes. */
  clean: string;
  /** Maps index in `ascii`/`clean` back to the exact character index in the raw input. */
  origIndexMap: number[];
}

/**
 * Builds a detection-only view that strips invisible zero-width format characters
 * and normalizes Bangla (০–৯), fullwidth (０–９), and Arabic-Indic (٠–٩ / ۰–۹)
 * digits to ASCII (0–9), preserving exact offsets back onto the original input.
 */
function buildNormalizedMatchView(text: string): NormalizedMatchView {
  let clean = '';
  let ascii = '';
  const origIndexMap: number[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ZERO_WIDTH_CHARS.has(ch)) continue;
    origIndexMap.push(i);
    clean += ch;

    const bnIdx = BANGLA_DIGITS.indexOf(ch);
    if (bnIdx >= 0) {
      ascii += String(bnIdx);
      continue;
    }
    const fwIdx = FULLWIDTH_DIGITS.indexOf(ch);
    if (fwIdx >= 0) {
      ascii += String(fwIdx);
      continue;
    }
    const arIdx = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (arIdx >= 0) {
      ascii += String(arIdx);
      continue;
    }
    const earIdx = EXT_ARABIC_INDIC_DIGITS.indexOf(ch);
    if (earIdx >= 0) {
      ascii += String(earIdx);
      continue;
    }
    ascii += ch;
  }

  return { ascii, clean, origIndexMap };
}

function mapSpanToOriginal(
  startClean: number,
  endClean: number,
  origIndexMap: number[]
): { start: number; end: number } | null {
  if (endClean <= startClean || origIndexMap.length === 0) return null;
  const clampedStart = Math.max(0, Math.min(startClean, origIndexMap.length - 1));
  const clampedEndLast = Math.max(clampedStart, Math.min(endClean - 1, origIndexMap.length - 1));
  return {
    start: origIndexMap[clampedStart],
    end: origIndexMap[clampedEndLast] + 1,
  };
}

interface TextSpan {
  start: number;
  end: number;
  category: PiiCategory;
  categories: PiiCategory[];
  placeholder: string;
}

const PLACEHOLDER_BY_CATEGORY: Record<PiiCategory, string> = {
  nid_or_brn: '[NID_REDACTED]',
  phone: '[PHONE_REDACTED]',
  passport: '[PASSPORT_REDACTED]',
  email: '[EMAIL_REDACTED]',
  otp_or_pin: '[OTP_REDACTED]',
  tin: '[TIN_REDACTED]',
  contextual_id: '[ID_REDACTED]',
  address: '[ADDRESS_REDACTED]',
  name: '[NAME_REDACTED]',
};

/** Official short government helplines that must NEVER be masked as sensitive IDs. */
const OFFICIAL_HELPLINES = new Set([
  '105',
  '106',
  '109',
  '16430',
  '16263',
  '16122',
  '16100',
  '16104',
  '26969',
  '333',
  '999',
  '1098',
  '10921',
]);

/** Collects spans of safe government non-PII formats so numeric detectors skip them. */
function collectExemptSpans(asciiText: string): Array<{ start: number; end: number }> {
  const exemptions: Array<{ start: number; end: number }> = [];

  const patterns: RegExp[] = [
    // Treasury challan codes such as 1-7301-0001-2681 (or Bengali normalized equivalents)
    /\b\d{1,2}-\d{4}-\d{4}-\d{4}\b/g,
    // ISO date-time timestamps such as 2026-12-26 13:15:46
    /\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\s+(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b/g,
    // ISO and DD/MM/YYYY or DD-MM-YYYY dates
    /\b(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])\b/g,
    /\b(?:0?[1-9]|[12]\d|3[01])[-/](?:0?[1-9]|1[0-2])[-/](?:19|20)\d{2}\b/g,
    // Currency amounts (৳1,725 | BDT 4025 | 1,500 টাকা | 1500 taka)
    /(?:৳|tk\.?|bdt)\s*\d[\d,]*(?:\.\d{1,2})?/gi,
    /\b\d[\d,]*(?:\.\d{1,2})?\s*(?:টাকা|taka|bdt|tk)\b/gi,
  ];

  for (const regex of patterns) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(asciiText)) !== null) {
      exemptions.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  return exemptions;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function isInsideExemption(
  start: number,
  end: number,
  exemptions: Array<{ start: number; end: number }>
): boolean {
  return exemptions.some((ex) => start >= ex.start && end <= ex.end);
}

function stripDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

/**
 * Merges overlapping redaction spans keeping the earliest/longest span cleanly
 * while retaining the union of detected categories (AUD-3-15).
 */
function mergeSpans(spans: TextSpan[]): TextSpan[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: TextSpan[] = [];
  for (const span of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev || span.start >= prev.end) {
      merged.push({ ...span, categories: [...span.categories] });
    } else {
      if (span.end > prev.end) {
        prev.end = span.end;
      }
      for (const cat of span.categories) {
        if (!prev.categories.includes(cat)) {
          prev.categories.push(cat);
        }
      }
    }
  }
  return merged;
}

/**
 * Deterministic + contextual layered PII detector and redactor for Bangladesh
 * citizen queries.
 *
 * Limitations (explicitly documented):
 * - Does NOT call any external cloud PII/DLP API (zero extra third-party data transfer).
 * - Cannot guarantee 100% recall on arbitrary prose names/addresses or heavily disguised text.
 * - Pair with UI minimization warnings, `store: false` on Gemini calls, and log exclusions.
 */
export function detectAndRedactPii(input: string): PiiRedactionResult {
  const { ascii, clean, origIndexMap } = buildNormalizedMatchView(input);
  const exemptions = collectExemptSpans(ascii);
  const spans: TextSpan[] = [];
  let ambiguousCount = 0;

  const pushCleanSpan = (startClean: number, endClean: number, category: PiiCategory) => {
    const mapped = mapSpanToOriginal(startClean, endClean, origIndexMap);
    if (!mapped || mapped.end <= mapped.start) return;
    spans.push({
      start: mapped.start,
      end: mapped.end,
      category,
      categories: [category],
      placeholder: PLACEHOLDER_BY_CATEGORY[category],
    });
  };

  // 1. Email addresses (anchored start avoids O(N^2) scanning on long alphanumeric runs)
  const emailRegex = /(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  for (let m = emailRegex.exec(ascii); m !== null; m = emailRegex.exec(ascii)) {
    pushCleanSpan(m.index, m.index + m[0].length, 'email');
  }

  // 2. Bangladesh mobile numbers (01[3-9]xxxxxxxx, (017) 12345678, 008801..., +8801..., +880 1..., 8801..., multi-script digits, zero-width safe)
  const bdPhoneRegex =
    /(?<![A-Za-z0-9])(?:(?:\+|00)?88[-\s.]?0[-\s.]?1[3-9]|\(01[3-9]\)|01[3-9])(?:[-\s.]?\d){8}(?!\d)/g;
  for (let m = bdPhoneRegex.exec(ascii); m !== null; m = bdPhoneRegex.exec(ascii)) {
    if (!isInsideExemption(m.index, m.index + m[0].length, exemptions)) {
      pushCleanSpan(m.index, m.index + m[0].length, 'phone');
    }
  }

  // 2b. Spelled-out phone/ID digit sequences (conservative: requires >= 7 consecutive digit words)
  const enDigitWord = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)';
  const enSpelledRegex = new RegExp(`\\b${enDigitWord}(?:[\\s,-]+${enDigitWord}){6,16}\\b`, 'gi');
  for (let m = enSpelledRegex.exec(clean); m !== null; m = enSpelledRegex.exec(clean)) {
    const isPhoneLike = /^(?:zero|oh)[\s,-]+one\b/i.test(m[0]);
    pushCleanSpan(m.index, m.index + m[0].length, isPhoneLike ? 'phone' : 'contextual_id');
  }
  const bnDigitWord = '(?:শূন্য|এক|দুই|তিন|চার|পাঁচ|ছয়|ছয়|সাত|আট|নয়|নয়)';
  const bnSpelledRegex = new RegExp(`${bnDigitWord}(?:[\\s,-]+${bnDigitWord}){6,16}`, 'g');
  for (let m = bnSpelledRegex.exec(clean); m !== null; m = bnSpelledRegex.exec(clean)) {
    const isPhoneLike = /^শূন্য[\s,-]+এক/.test(m[0]);
    pushCleanSpan(m.index, m.index + m[0].length, isPhoneLike ? 'phone' : 'contextual_id');
  }

  // 3. Passport-like numbers (1–2 ASCII letters + 7–8 digits, optional space/hyphen)
  const passportRegex = /(?<![A-Za-z0-9/])([A-Z]{1,2}[-\s]?\d{7,8})(?![A-Za-z0-9])/gi;
  for (let m = passportRegex.exec(ascii); m !== null; m = passportRegex.exec(ascii)) {
    const start = m.index;
    const end = start + m[0].length;
    if (isInsideExemption(start, end, exemptions)) continue;
    pushCleanSpan(start, end, 'passport');
  }

  // 4. Context-triggered OTP / PIN / generic secret code (4–8 digits, incl. spaced "১ ২ ৩ ৪ ৫ ৬")
  const otpContextRegex =
    /(?:otp|ওটিপি|one[-\s]?time\s*password|পিন(?:\s*(?:নম্বর|নাম্বার))?|(?<![a-z])pin(?![a-z])|ভেরিফিকেশন\s*কোড|verification\s*code|secret\s*code|passcode|পাসকোড|2fa(?:\s*code)?|two[-\s]?factor(?:\s*code)?|(?:my|the|security|login|গোপন)\s+(?:code|কোড)|(?<!challan\s|চালান\s)(?<![a-z])code(?![a-z])\s*(?:is|was|:|=)|(?<!চালান\s)কোড\s*(?:হলো|হচ্ছে|:|=))\s*(?:(?:number|no\.?|code)(?![a-z])|নম্বর|নাম্বার|কোড)?\s*(?:(?:i|we|you)\s+(?:received|got|have|had|entered|sent)\s+)?(?:is|was|are|were|হলো|হচ্ছে|:|=|-|#|\s){0,12}(\d[\d\s-]{2,14}\d)(?!\d)/gi;
  const strongSecretCueRegex =
    /(?:otp|ওটিপি|one[-\s]?time|পিন|\bpin\b|ভেরিফিকেশন|verification|secret\s*code|passcode|পাসকোড|2fa|two[-\s]?factor|security|login|গোপন|my\s+code|the\s+code)/i;
  for (let m = otpContextRegex.exec(ascii); m !== null; m = otpContextRegex.exec(ascii)) {
    const value = m[1];
    const digits = stripDigits(value);
    const valStart = m.index + m[0].lastIndexOf(value);
    const valEnd = valStart + value.length;
    if (isInsideExemption(valStart, valEnd, exemptions)) continue;
    // Skip unambiguous 4-digit calendar years (19xx/20xx) on generic "কোড হলো" / "code is" triggers
    if (
      digits.length === 4 &&
      /^(?:19|20)\d{2}$/.test(value.trim()) &&
      !strongSecretCueRegex.test(m[0])
    ) {
      continue;
    }
    if (digits.length >= 4 && digits.length <= 8 && !OFFICIAL_HELPLINES.has(digits)) {
      pushCleanSpan(valStart, valEnd, 'otp_or_pin');
    }
  }

  // 5. Context-triggered TIN (12 digits near tin|টিআইএন|e-tin|ই-টিন)
  const tinContextRegex =
    /(?:e-?tin|ই-?টিন|টিআইএন|(?<![a-z])tin(?![a-z]))\s*(?:number|no\.?|নম্বর|হলো|is|:|=|-|\s){0,16}(\d[\d\s-]{10,16}\d)(?!\d)/gi;
  for (let m = tinContextRegex.exec(ascii); m !== null; m = tinContextRegex.exec(ascii)) {
    const value = m[1];
    const digits = stripDigits(value);
    if (digits.length === 12) {
      const valStart = m.index + m[0].lastIndexOf(value);
      pushCleanSpan(valStart, valStart + value.length, 'tin');
    }
  }

  // 6. Context-triggered NID / Birth Registration / Passport / ID numbers (6–17 digits)
  const idContextRegex =
    /(?:nid|এনআইডি|জাত(?:ী|ি)য়\s*পরিচয়(?:\s*পত্র)?|national\s*id|smart\s*card|স্মার্ট\s*কার্ড|birth\s*reg(?:istration)?(?:\s*no\.?|\s*number)?|brc|brn|জন্ম\s*নিবন্ধন(?:\s*নম্বর)?|পাসপোর্ট(?:\s*নম্বর)?|passport(?:\s*no\.?|\s*number)?|id\s*(?:no\.?|number)|আইডি(?:\s*নম্বর)?)\s*(?:is|হলো|হচ্ছে|নং|no\.?|number|:|=|-|\s){0,20}(\d[\d\s-]{4,22}\d)(?!\d)/gi;
  for (let m = idContextRegex.exec(ascii); m !== null; m = idContextRegex.exec(ascii)) {
    const value = m[1];
    const valStart = m.index + m[0].lastIndexOf(value);
    const valEnd = valStart + value.length;
    if (isInsideExemption(valStart, valEnd, exemptions)) continue;
    const digits = stripDigits(value);
    if (OFFICIAL_HELPLINES.has(digits)) continue;
    if (digits.length === 10 || digits.length === 13 || digits.length === 17) {
      pushCleanSpan(valStart, valEnd, 'nid_or_brn');
    } else if (digits.length === 12 && /tin|টিন/i.test(m[0])) {
      pushCleanSpan(valStart, valEnd, 'tin');
    } else if (digits.length >= 6 && digits.length <= 18) {
      pushCleanSpan(valStart, valEnd, 'contextual_id');
    }
  }

  // 7. Standalone 10-, 13-, or 17-digit NID / Smart NID / BRN numbers (contiguous or grouped)
  const standaloneDigitRunRegex = /(?<!\d)(\d(?:[\s-]?\d){9,20})(?!\d)/g;
  for (
    let m = standaloneDigitRunRegex.exec(ascii);
    m !== null;
    m = standaloneDigitRunRegex.exec(ascii)
  ) {
    const rawMatch = m[1];
    const mapped = mapSpanToOriginal(m.index, m.index + rawMatch.length, origIndexMap);
    if (!mapped) continue;
    if (isInsideExemption(m.index, m.index + rawMatch.length, exemptions)) continue;
    if (spans.some((s) => overlaps(mapped.start, mapped.end, s.start, s.end))) continue;

    if (/^\d{4}\s+\d{4}$/.test(rawMatch.trim())) continue;

    const digits = stripDigits(rawMatch);
    if (OFFICIAL_HELPLINES.has(digits)) continue;

    if (digits.length === 10 || digits.length === 13 || digits.length === 17) {
      pushCleanSpan(m.index, m.index + rawMatch.length, 'nid_or_brn');
    } else if (digits.length === 12) {
      ambiguousCount += 1;
    } else if (digits.length >= 8 && digits.length <= 9) {
      ambiguousCount += 1;
    } else if (digits.length === 11 && !digits.startsWith('01')) {
      ambiguousCount += 1;
    }
  }

  // 8. Explicit labeled residential addresses AND natural Bangla residence patterns with road/house cues
  const addressRegex =
    /(?:my\s+address\s+is|address\s*:|ঠিকানা\s*[:ঃ]|আমার\s*ঠিকানা(?:\s*হলো|\s*[:ঃ])?)\s*([^\n।?!;]{6,140})/gi;
  for (let m = addressRegex.exec(clean); m !== null; m = addressRegex.exec(clean)) {
    const val = m[1].trim();
    if (!val) continue;
    if (/(কীভাবে|কিভাবে|কোথায়|কোথায়|how|where|change|পরিবর্তন|সংশোধন|correction|লাগে|needed)/i.test(val)) {
      continue;
    }
    const valStart = m.index + m[0].indexOf(m[1]);
    pushCleanSpan(valStart, valStart + m[1].trimEnd().length, 'address');
  }

  // Natural Bangla address phrase (e.g., "আমি ধানমন্ডি ৩২ নম্বর রোডের ১২ নম্বর বাসায় থাকি")
  const bnNaturalAddressRegex =
    /(?:আমি\s+)([^\n।?!;]{4,100}?(?:রোড|রোডের|রাস্তা|বাসা|বাসায়|বাসায়|বাড়ি|বাড়ি|হোল্ডিং|সেক্টর|ব্লক)[^\n।?!;]{0,60}?(?:বাসায়|বাসায়|বাড়িতে|বাড়িতে|এলাকায়|এলাকায়|ফ্ল্যাটে|ফ্লাটে)\s*থাকি)/g;
  for (let m = bnNaturalAddressRegex.exec(clean); m !== null; m = bnNaturalAddressRegex.exec(clean)) {
    const val = m[1];
    if (!val || /(কোথায়|কোথায়|কীভাবে|কিভাবে)/.test(val)) continue;
    const valStart = m.index + m[0].indexOf(val);
    pushCleanSpan(valStart, valStart + val.length, 'address');
  }

  // 9. Explicitly self-introduced personal names (Bangla & English)
  // Intentionally strict to NEVER mask civic queries like "আমার নাম সংশোধন করতে চাই" or "I am applying..."
  const civicNameExcludeRegex =
    /(সংশোধন|পরিবর্তন|ভুল|বানান|নতুন|যুক্ত|বাদ|আপডেট|ঠিক|মিল|আলাদা|বদল|হারায়|হারায়|কিভাবে|কীভাবে|করতে|চাই|হবে|লাগবে|পাচ্ছি|জানতে|সমস্যা|পাসপোর্ট|এনআইডি|জানা|জানি|(?:^|\s)(?:কী|কি)(?:\s|$)|correction|change|wrong|spell|error|update|mismatch|missing|unknown)/i;
  const bnOrExplicitNameRegex =
    /(?:my\s+name\s+is|i\s+am\s+called|আমার\s+নাম\s+হলো|আমার\s+নাম\s*[:ঃ]|(?<![\u0980-\u09FFA-Za-z])নাম\s*[:ঃ]|আমার\s+নাম)\s+([^,।?!;\n]{2,60})/gi;
  for (let m = bnOrExplicitNameRegex.exec(clean); m !== null; m = bnOrExplicitNameRegex.exec(clean)) {
    const rawVal = m[1].trim();
    if (!rawVal) continue;
    const clauseEnd = rawVal.search(
      /\s+(and|my|for|want|need|from|with|এবং|আর|আমার|আমি|জন্য|চাই|পাসপোর্ট|এনআইডি|জন্ম)\b/i
    );
    const trimmedVal = (clauseEnd > 0 ? rawVal.slice(0, clauseEnd) : rawVal).trim();
    if (trimmedVal.length < 2) continue;
    if (civicNameExcludeRegex.test(trimmedVal)) continue;
    const valStart = m.index + m[0].indexOf(m[1]);
    pushCleanSpan(valStart, valStart + trimmedVal.length, 'name');
  }

  // English "I am <Proper Name>" (strictly requires Capitalized First [+ optional Middle/Last] tokens)
  const enIAmSkip = new Set([
    'Applying',
    'Looking',
    'Trying',
    'Asking',
    'Checking',
    'Writing',
    'Living',
    'Working',
    'Studying',
    'Unable',
    'Ready',
    'Eligible',
    'Waiting',
    'Married',
    'Single',
    'Student',
    'Citizen',
    'Bangladeshi',
    'Currently',
    'Already',
    'Planning',
    'Interested',
    'Calling',
    'From',
    'Here',
    'Sure',
    'Sorry',
    'Happy',
    'Not',
    'Still',
    'New',
    'Going',
    'Dhaka',
    'Chattogram',
    'Sylhet',
    'Khulna',
    'Rajshahi',
    'Barishal',
    'Rangpur',
    'Mymensingh',
  ]);
  const enIAmNameRegex = /\bI\s+am\s+([A-Z][a-z]{1,24}(?:\s+[A-Z][a-z]{1,24}){0,2})(?=\s|[.,;!?]|$)/g;
  for (let m = enIAmNameRegex.exec(clean); m !== null; m = enIAmNameRegex.exec(clean)) {
    const fullName = m[1];
    const firstWord = fullName.split(/\s+/)[0];
    if (enIAmSkip.has(firstWord)) continue;
    const valStart = m.index + m[0].lastIndexOf(fullName);
    pushCleanSpan(valStart, valStart + fullName.length, 'name');
  }

  const merged = mergeSpans(spans);
  if (merged.length === 0) {
    return {
      sanitizedText: input,
      redacted: false,
      categories: [],
      redactedCount: 0,
      ambiguousCount,
      blocked: false,
    };
  }

  let result = '';
  let cursor = 0;
  const categorySet = new Set<PiiCategory>();
  for (const span of merged) {
    result += input.slice(cursor, span.start);
    result += span.placeholder;
    for (const cat of span.categories) {
      categorySet.add(cat);
    }
    cursor = span.end;
  }
  result += input.slice(cursor);

  return {
    sanitizedText: result,
    redacted: true,
    categories: Array.from(categorySet),
    redactedCount: merged.length,
    ambiguousCount,
    blocked: false,
  };
}

/**
 * Fail-closed wrapper around detectAndRedactPii.
 * Never returns unprotected raw input if input is malformed, oversized, or if
 * the detector throws unexpectedly.
 */
export function protectUserTextSafe(
  raw: unknown,
  detector: (text: string) => PiiRedactionResult = detectAndRedactPii
): PiiRedactionResult {
  if (typeof raw !== 'string') {
    return {
      sanitizedText: '',
      redacted: false,
      categories: [],
      redactedCount: 0,
      ambiguousCount: 0,
      blocked: true,
      blockReason: 'INVALID_INPUT',
    };
  }

  if (raw.length > MAX_PII_INPUT_LENGTH) {
    return {
      sanitizedText: '',
      redacted: false,
      categories: [],
      redactedCount: 0,
      ambiguousCount: 0,
      blocked: true,
      blockReason: 'INPUT_OVERSIZED',
    };
  }

  try {
    return detector(raw);
  } catch {
    return {
      sanitizedText: '',
      redacted: false,
      categories: [],
      redactedCount: 0,
      ambiguousCount: 0,
      blocked: true,
      blockReason: 'DETECTION_FAILED',
    };
  }
}

export function buildPrivacyNotice(result: PiiRedactionResult): PiiPrivacyNotice | null {
  if (result.blocked) {
    return {
      redacted: false,
      blocked: true,
      categories: [],
      ambiguousCount: 0,
      message_bn:
        'নিরাপত্তা যাচাই সম্পন্ন করা যায়নি বলে আপনার বার্তাটি AI মডেলে পাঠানো হয়নি। ব্যক্তিগত তথ্য ছাড়া সংক্ষেপে আবার লিখুন।',
      message_en:
        'For your safety, your message was not forwarded to the AI model because privacy screening could not complete. Please retry briefly without personal data.',
    };
  }

  if (result.redacted) {
    return {
      redacted: true,
      blocked: false,
      categories: result.categories,
      ambiguousCount: result.ambiguousCount,
      message_bn:
        'নিরাপত্তার স্বার্থে আপনার বার্তায় থাকা সংবেদনশীল ব্যক্তিগত তথ্য স্বয়ংক্রিয়ভাবে গোপন করা হয়েছে এবং মূল তথ্য AI বা ডেটাবেজে সংরক্ষণ করা হয়নি।',
      message_en:
        'Sensitive personal details in your message were automatically masked and were not sent raw to the AI provider or saved.',
    };
  }

  if (result.ambiguousCount > 0) {
    return {
      redacted: false,
      blocked: false,
      categories: [],
      ambiguousCount: result.ambiguousCount,
      message_bn:
        'আপনার বার্তায় একটি দীর্ঘ সংখ্যা পাওয়া গেছে। এটি যদি কোনো ব্যক্তিগত নম্বর (যেমন TIN/আইডি/চালান ব্যক্তিগত তথ্য) হয়, অনুগ্রহ করে পরবর্তী বার্তায় তা দেবেন না।',
      message_en:
        'Your message contains a long numeric sequence. If it is a personal ID or private reference number, please avoid sharing it.',
    };
  }

  return null;
}
