export interface UrlValidationOptions {
  /**
   * HTTPS is required by default for government portals and official sources.
   * Set to true ONLY for explicitly documented legacy HTTP exceptions.
   */
  allowHttp?: boolean;
  /** Maximum accepted raw URL length. */
  maxLength?: number;
  /** Reject explicit non-default ports (e.g. :8443, :8080) and trailing dots on official URLs. */
  rejectNonDefaultPort?: boolean;
}

export type UrlValidationResult =
  | { ok: true; url: string; hostname: string }
  | { ok: false; reason: string };

const CONTROL_OR_WHITESPACE_REGEX = /[\u0000-\u001F\u007F\s]/;
const FORBIDDEN_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);
const IPV4_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOSTNAME_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function isValidPublicHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false;
  const lower = hostname.toLowerCase();
  if (FORBIDDEN_HOSTNAMES.has(lower)) return false;

  // Reject bracketed IPv6 literals or malformed brackets for public government portal URLs
  if (lower.startsWith('[') || lower.endsWith(']')) return false;

  // Reject raw IPv4 addresses (government service portals must use domain names)
  if (IPV4_REGEX.test(lower)) return false;

  // Require at least one dot (domain.tld) and no leading/trailing/empty labels
  if (lower.startsWith('.') || lower.endsWith('.') || !lower.includes('.')) return false;
  const labels = lower.split('.');
  if (labels.length < 2) return false;

  for (const label of labels) {
    if (!label || !HOSTNAME_LABEL_REGEX.test(label)) {
      return false;
    }
  }

  // Require an alphabetic TLD of at least 2 characters (or punycode xn--...)
  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i.test(tld)) {
    return false;
  }

  return true;
}

/**
 * Validates and normalizes an external URL using the standard WHATWG URL parser.
 * Defaults to HTTPS-only and strictly rejects javascript:, data:, file:, vbscript:,
 * embedded credentials, malformed hostnames, whitespace/control chars, and local hosts.
 */
export function validateAndNormalizeUrl(
  raw: unknown,
  options: UrlValidationOptions = {}
): UrlValidationResult {
  const allowHttp = options.allowHttp === true;
  const maxLength = options.maxLength ?? 500;

  if (typeof raw !== 'string') {
    return { ok: false, reason: 'URL must be a string' };
  }

  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > maxLength) {
    return { ok: false, reason: `URL length must be between 8 and ${maxLength} characters` };
  }

  if (CONTROL_OR_WHITESPACE_REGEX.test(trimmed)) {
    return { ok: false, reason: 'URL must not contain whitespace or control characters' };
  }

  // Early check to ensure an explicit http/https scheme exists and reject protocol-relative or ambiguous strings
  const lowerPrefix = trimmed.toLowerCase();
  if (allowHttp) {
    if (!lowerPrefix.startsWith('https://') && !lowerPrefix.startsWith('http://')) {
      return { ok: false, reason: 'URL must start with https:// or http://' };
    }
  } else if (!lowerPrefix.startsWith('https://')) {
    return { ok: false, reason: 'URL must use https://' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'URL is malformed' };
  }

  const allowedProtocols = allowHttp ? new Set(['https:', 'http:']) : new Set(['https:']);
  if (!allowedProtocols.has(parsed.protocol)) {
    return {
      ok: false,
      reason: allowHttp
        ? `Unsupported URL protocol "${parsed.protocol}"`
        : `HTTPS is required (got "${parsed.protocol}")`,
    };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URL must not contain embedded credentials' };
  }

  if (options.rejectNonDefaultPort === true) {
    const schemeEnd = trimmed.indexOf('://') + 3;
    const afterScheme = trimmed.slice(schemeEnd);
    const authorityEnd = afterScheme.search(/[/?#]/);
    const rawAuthority = authorityEnd >= 0 ? afterScheme.slice(0, authorityEnd) : afterScheme;
    if (rawAuthority.includes(':')) {
      const colonIdx = rawAuthority.lastIndexOf(':');
      const portPart = rawAuthority.slice(colonIdx + 1);
      const defaultPort = parsed.protocol === 'https:' ? '443' : '80';
      if (portPart !== defaultPort) {
        return { ok: false, reason: 'Non-default port is not allowed for official URLs' };
      }
    }
    if (parsed.port !== '') {
      return { ok: false, reason: 'Non-default port is not allowed for official URLs' };
    }
    const rawHost = rawAuthority.includes(':')
      ? rawAuthority.slice(0, rawAuthority.lastIndexOf(':'))
      : rawAuthority;
    if (rawHost.endsWith('.')) {
      return { ok: false, reason: 'Trailing dot hostname is not allowed' };
    }
  }

  if (!isValidPublicHostname(parsed.hostname)) {
    return { ok: false, reason: 'URL hostname is invalid or not allowed' };
  }

  return {
    ok: true,
    url: parsed.toString(),
    hostname: parsed.hostname.toLowerCase(),
  };
}

/**
 * Returns a safe, normalized HTTPS URL string for href attributes, or '#' if invalid/unsafe.
 */
export function getSafeUrl(url: string | undefined | null): string {
  const res = validateAndNormalizeUrl(url);
  return res.ok ? res.url : '#';
}

/**
 * Safely extracts a normalized hostname from a validated URL without throwing.
 */
export function getSafeHostname(url: string | undefined | null, fallback = ''): string {
  const res = validateAndNormalizeUrl(url);
  return res.ok ? res.hostname : fallback;
}

const BANGLA_ERR_DIGITS = '০১২৩৪৫৬৭৮৯';
const FULLWIDTH_ERR_DIGITS = '０１２３４５６７８９';
const ARABIC_ERR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EXT_ARABIC_ERR_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function normalizeDigitsPreservingLength(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const bn = BANGLA_ERR_DIGITS.indexOf(ch);
    if (bn >= 0) {
      out += String(bn);
      continue;
    }
    const fw = FULLWIDTH_ERR_DIGITS.indexOf(ch);
    if (fw >= 0) {
      out += String(fw);
      continue;
    }
    const ar = ARABIC_ERR_DIGITS.indexOf(ch);
    if (ar >= 0) {
      out += String(ar);
      continue;
    }
    const ear = EXT_ARABIC_ERR_DIGITS.indexOf(ch);
    if (ear >= 0) {
      out += String(ear);
      continue;
    }
    out += ch;
  }
  return out;
}

function redactByAsciiDigitPattern(
  text: string,
  pattern: RegExp,
  replacement: string
): string {
  const ascii = normalizeDigitsPreservingLength(text);
  const matches: Array<{ start: number; end: number }> = [];
  pattern.lastIndex = 0;
  for (let m = pattern.exec(ascii); m !== null; m = pattern.exec(ascii)) {
    matches.push({ start: m.index, end: m.index + m[0].length });
  }
  if (matches.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const span of matches) {
    if (span.start < cursor) continue;
    result += text.slice(cursor, span.start) + replacement;
    cursor = span.end;
  }
  return result + text.slice(cursor);
}

function redactOtpByContext(text: string): string {
  const ascii = normalizeDigitsPreservingLength(text);
  const pattern =
    /(?:otp|ওটিপি|one[-\s]?time\s*password|পিন(?:\s*(?:নম্বর|নাম্বার))?|(?<![a-z])pin(?![a-z])|ভেরিফিকেশন\s*কোড|verification\s*code|secret\s*code|passcode|পাসকোড|2fa(?:\s*code)?|two[-\s]?factor(?:\s*code)?)\s*(?:(?:number|no\.?|code)(?![a-z])|নম্বর|নাম্বার|কোড)?\s*(?:(?:i|we|you)\s+(?:received|got|have|had|entered|sent)\s+)?(?:is|was|are|were|হলো|হচ্ছে|:|=|-|#|\s){0,12}(\d[\d\s-]{2,14}\d)(?!\d)/gi;
  const spans: Array<{ start: number; end: number }> = [];
  for (let m = pattern.exec(ascii); m !== null; m = pattern.exec(ascii)) {
    const value = m[1];
    const digitsOnly = value.replace(/\D/g, '');
    if (digitsOnly.length < 4 || digitsOnly.length > 8) continue;
    const valStart = m.index + m[0].lastIndexOf(value);
    spans.push({ start: valStart, end: valStart + value.length });
  }
  if (spans.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    result += text.slice(cursor, span.start) + '[OTP_REDACTED]';
    cursor = span.end;
  }
  return result + text.slice(cursor);
}

function redactIdsPreservingChallan(text: string): string {
  const ascii = normalizeDigitsPreservingLength(text);
  const pattern = /(?<!\d)\d(?:[\s-]?\d){9,16}(?!\d)/g;
  const spans: Array<{ start: number; end: number }> = [];
  for (let m = pattern.exec(ascii); m !== null; m = pattern.exec(ascii)) {
    const matched = m[0];
    const start = m.index;
    const end = start + matched.length;
    // Preserve official Bangladesh treasury challan format (e.g. 1-7301-0001-2681)
    if (/^\d{1,2}-\d{4}-\d{4}-\d{4}$/.test(matched)) continue;
    // Preserve diagnostic timestamp prefix like "2026-12-26 13:15:46"
    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}$/.test(matched) && /^:\d{2}/.test(ascii.slice(end))) {
      continue;
    }
    spans.push({ start, end });
  }
  if (spans.length === 0) return text;
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    result += text.slice(cursor, span.start) + '[ID_REDACTED]';
    cursor = span.end;
  }
  return result + text.slice(cursor);
}

/**
 * Strips query strings (including ?key=...), Bearer tokens, JSON secret fields,
 * stack traces, zero-width format characters, OTP/PIN sequences, and PII-shaped
 * identifiers (including mixed ASCII/Unicode and hyphenated digits) from error
 * messages before logging or returning diagnostics.
 */
export function sanitizeErrorMessage(input: unknown): string {
  const raw = input instanceof Error ? input.message : String(input ?? 'Unknown error');
  const firstLine = (raw.split(/\r?\n/)[0] ?? '').replace(/[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g, '');
  const stripped = firstLine
    .replace(/\b(x-(?:goog-)?api-key)\s*[:=]\s*[^\s"',;)]+/gi, '$1: [REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{6,}\b/g, '[API_KEY_REDACTED]')
    .replace(/\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Authorization: Bearer [REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, 'Bearer [REDACTED]')
    .replace(
      /("(?:api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|token|secret|password|client[-_]?secret|user[-_]?id|uid|email|tenant[-_]?id|provider[-_]?id)"\s*:\s*")[^"]*(")/gi,
      '$1[REDACTED]$2'
    )
    .replace(/"providerInfo"\s*:\s*\[[^\]]*\]/gi, '"providerInfo":[REDACTED]')
    .replace(/(\b(?:key|api_?key|token|access_token|secret|password)=)[^&\s"'<>)]+/gi, '$1[REDACTED]')
    .replace(/https?:\/\/[^\s"'<>)]+\?[^\s"'<>)]+/gi, (match) => {
      const qIndex = match.indexOf('?');
      return qIndex >= 0 ? `${match.slice(0, qIndex)}?[REDACTED]` : match;
    })
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL_REDACTED]')
    .replace(/\b(?:[A-Z]{1,2}\d{7,8})\b/g, '[PASSPORT_REDACTED]');

  const phoneRedacted = redactByAsciiDigitPattern(
    stripped,
    /(?<![A-Za-z0-9])(?:(?:\+|00)?88[-\s.]?0[-\s.]?1[3-9]|\(01[3-9]\)|01[3-9])(?:[-\s.]?\d){8}(?!\d)/g,
    '[PHONE_REDACTED]'
  );
  const otpRedacted = redactOtpByContext(phoneRedacted);
  const idRedacted = redactIdsPreservingChallan(otpRedacted);
  return idRedacted.slice(0, 400);
}
