import { validateAndNormalizeUrl } from './urlValidation.ts';

export interface VerifiedDomainEntry {
  hostname: string;
  authority: string;
  status: 'active' | 'pending_review';
  lastVerified: string;
  notes: string;
}

/**
 * Centralized allowlist of verified Bangladesh government domains derived strictly
 * from src/shared/knowledgeBaseSeed.ts and independently probed HTTPS (TLS=0) portals
 * from the Stage 2 independent audit.
 *
 * Maintenance rule:
 * - Add only pure-ASCII HTTPS domains verified directly from official authorities.
 * - Never add data.gov.bd while AdSense script corruption persists.
 * - Never add domains with broken/self-signed TLS certificates.
 */
export const VERIFIED_GOV_DOMAIN_REGISTRY: ReadonlyArray<VerifiedDomainEntry> = [
  {
    hostname: 'bdris.gov.bd',
    authority: 'Office of the Registrar General (BDRIS)',
    status: 'active',
    lastVerified: '2026-12-01',
    notes: 'Seeded official source (birth registration & correction).',
  },
  {
    hostname: 'services.nidw.gov.bd',
    authority: 'Bangladesh Election Commission (NID Wing)',
    status: 'active',
    lastVerified: '2026-12-01',
    notes: 'Seeded official source (NID correction & services).',
  },
  {
    hostname: 'www.epassport.gov.bd',
    authority: 'Department of Immigration & Passports (DIP)',
    status: 'active',
    lastVerified: '2026-12-01',
    notes: 'Seeded official source (e-Passport portal).',
  },
  {
    hostname: 'epassport.gov.bd',
    authority: 'Department of Immigration & Passports (DIP)',
    status: 'active',
    lastVerified: '2026-12-01',
    notes: 'Apex domain companion to www.epassport.gov.bd.',
  },
  {
    hostname: 'pcc.police.gov.bd',
    authority: 'Bangladesh Police',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Seeded official source; GET /ords/f?p=500 verified (HEAD returns 404).',
  },
  {
    hostname: 'bangladesh.gov.bd',
    authority: 'ICT Division / Cabinet Division',
    status: 'pending_review',
    lastVerified: '2026-11-15',
    notes: 'Bangladesh National Portal.',
  },
  {
    hostname: 'mutation.land.gov.bd',
    authority: 'Ministry of Land',
    status: 'active',
    lastVerified: '2026-11-20',
    notes: 'Seeded official source (e-Mutation).',
  },
  {
    hostname: 'land.gov.bd',
    authority: 'Ministry of Land',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Stage 2 independently verified HTTP 200 TLS=0.',
  },
  {
    hostname: 'ldtax.land.gov.bd',
    authority: 'Ministry of Land',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Independently verified HTTP 200 TLS=0 (prefer over ldtax.gov.bd 403).',
  },
  {
    hostname: 'dlrms.land.gov.bd',
    authority: 'Ministry of Land (DLRMS)',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Independently verified HTTP 200 TLS=0.',
  },
  {
    hostname: 'erevenue.dncc.gov.bd',
    authority: 'Dhaka North City Corporation',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Independently verified HTTP 200 TLS=0.',
  },
  {
    hostname: 'erevenue.dscc.gov.bd',
    authority: 'Dhaka South City Corporation',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Independently verified HTTP 200 TLS=0.',
  },
  {
    hostname: 'etaxnbr.gov.bd',
    authority: 'National Board of Revenue (NBR)',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Independently verified HTTP 200 TLS=0.',
  },
  {
    hostname: 'bsp.brta.gov.bd',
    authority: 'Bangladesh Road Transport Authority (BRTA)',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Independently verified HTTP 200 TLS=0.',
  },
  {
    hostname: 'www.grs.gov.bd',
    authority: 'Cabinet Division (Grievance Redress System)',
    status: 'active',
    lastVerified: '2026-12-24',
    notes: 'Independently verified HTTP 200 TLS=0.',
  },
];

export const VERIFIED_GOV_HOSTNAMES: ReadonlySet<string> = new Set(
  VERIFIED_GOV_DOMAIN_REGISTRY.map((d) => d.hostname)
);

/**
 * Explicitly quarantined/blocked hosts with verified TLS defects or integrity anomalies.
 */
export const QUARANTINED_HOST_REASONS: Readonly<Record<string, string>> = {
  'etradelicense.gov.bd': 'TLS certificate hostname mismatch (curl exit 60 / TLS=1) observed on 2026-12-24.',
  'www.dae.gov.bd': 'Self-signed TLS certificate (TLS=18) observed on 2026-12-24.',
  'dae.gov.bd': 'Quarantined companion host pending valid TLS verification.',
  'data.gov.bd': 'Persistent third-party AdSense script corruption on API responses observed on 2026-12-24.',
  'ldtax.gov.bd': 'Returned HTTP 403; use verified https://ldtax.land.gov.bd/ instead.',
};

const OPEN_REDIRECT_PARAM_NAMES = new Set([
  'redirect',
  'redirect_uri',
  'redirect_url',
  'return',
  'returnurl',
  'return_url',
  'next',
  'goto',
  'url',
  'dest',
  'destination',
  'target',
  'continue',
]);

export function hasNonAsciiOrPunycode(hostname: string): boolean {
  if (/[^\x00-\x7F]/.test(hostname)) return true;
  const labels = hostname.toLowerCase().split('.');
  return labels.some((label) => label.startsWith('xn--'));
}

const GOV_BD_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Verifies a hostname belongs strictly to a valid Bangladesh `.gov.bd` domain
 * (at least one pure-ASCII label before `.gov.bd`, no punycode, no trailing dot).
 */
export function isApprovedGovBdHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false;
  const lower = hostname.toLowerCase();
  if (hasNonAsciiOrPunycode(lower)) return false;
  if (lower.endsWith('.') || !lower.endsWith('.gov.bd')) return false;
  const labels = lower.split('.');
  if (labels.length < 3) return false;
  return labels.every((label) => GOV_BD_LABEL_REGEX.test(label));
}

export function checkCrossHostRedirectParam(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  for (const [paramKey, paramVal] of parsed.searchParams.entries()) {
    if (OPEN_REDIRECT_PARAM_NAMES.has(paramKey.toLowerCase()) && paramVal.trim()) {
      const trimmedVal = paramVal.trim();
      if (/^(?:https?:|\/\/|javascript:|data:|file:|vbscript:)/i.test(trimmedVal)) {
        try {
          const target = new URL(trimmedVal, parsed.origin);
          if (target.hostname.toLowerCase() !== host) {
            return `Suspicious cross-host redirect parameter "${paramKey}"`;
          }
        } catch {
          return `Malformed redirect parameter "${paramKey}"`;
        }
      }
    }
  }
  return null;
}

export function getQuarantineReason(rawUrlOrHost: string): string | null {
  const cleaned = rawUrlOrHost.trim().toLowerCase().replace(/\.+$/, '');
  let host = cleaned;
  if (cleaned.includes('://')) {
    try {
      host = new URL(cleaned).hostname.toLowerCase().replace(/\.+$/, '');
    } catch {
      return null;
    }
  } else {
    host = cleaned.split('/')[0]?.split('?')[0]?.split('#')[0] ?? cleaned;
  }
  return QUARANTINED_HOST_REASONS[host] ?? null;
}

export function isQuarantinedHost(rawUrlOrHost: string): boolean {
  return getQuarantineReason(rawUrlOrHost) !== null;
}

export interface OfficialUrlCheckResult {
  ok: boolean;
  normalizedUrl?: string;
  hostname?: string;
  reason?: string;
}

/**
 * Strictly validates an official government URL structurally (no outbound HTTP fetches).
 */
export function validateOfficialGovernmentUrl(
  raw: string,
  options?: { allowedHostnames?: ReadonlySet<string> }
): OfficialUrlCheckResult {
  const structural = validateAndNormalizeUrl(raw, {
    allowHttp: false,
    maxLength: 500,
    rejectNonDefaultPort: true,
  });
  if (!structural.ok) {
    return { ok: false, reason: structural.reason };
  }

  let parsed: URL;
  try {
    parsed = new URL(structural.url);
  } catch {
    return { ok: false, reason: 'URL is malformed' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) {
    return { ok: false, reason: 'Trailing dot hostname is not allowed' };
  }
  if (hasNonAsciiOrPunycode(host)) {
    return { ok: false, reason: 'Unicode/punycode hostname is not allowed for official links' };
  }
  const quarantine = QUARANTINED_HOST_REASONS[host];
  if (quarantine) {
    return { ok: false, reason: `Domain is quarantined: ${quarantine}` };
  }

  const redirectErr = checkCrossHostRedirectParam(parsed);
  if (redirectErr) {
    return { ok: false, reason: redirectErr };
  }

  const allowset = options?.allowedHostnames ?? VERIFIED_GOV_HOSTNAMES;
  if (!allowset.has(host)) {
    return { ok: false, reason: `Domain "${host}" is not in the allowed official domain list` };
  }

  return { ok: true, normalizedUrl: parsed.toString(), hostname: host };
}

export interface TextUrlCandidate {
  raw: string;
  kind: 'markdown' | 'scheme' | 'protocol_relative' | 'www' | 'bare_domain';
}

const UNSAFE_OR_EXPLICIT_SCHEME_REGEX =
  /\b(?:https?|ftp|file|javascript|data|vbscript):[^\s<>"')\]।,]+/gi;
const MARKDOWN_LINK_REGEX = /\[[^\]]*\]\(\s*<?([^)>\s]+)>?([^)]*)\)/gi;
const PROTOCOL_RELATIVE_REGEX = /(?:^|[\s(>])(\/\/[a-z0-9.-]+\.[^\s<>"')\]।,]+)/gi;
const URL_SUFFIX_PATTERN = String.raw`(?::\d{1,5})?(?:[/?#][^\s<>"')\]।,]*)?`;
const WWW_HOST_REGEX = new RegExp(
  String.raw`\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+${URL_SUFFIX_PATTERN}`,
  'gi'
);
// Matches bare IPv4 literals (e.g., 127.0.0.1/admin) and bracketed IPv6 literals (e.g., [::1]/admin)
const BARE_IP_REGEX = new RegExp(
  String.raw`(?:^|[\s(>])((?:\[(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}\]|(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})${URL_SUFFIX_PATTERN})(?=$|[\s<>"')\]।,;!?])`,
  'gi'
);
// Matches bare ASCII or punycode domains across .bd/.gov.bd, common shorteners, and modern/cloud/abuse TLDs
const BARE_DOMAIN_TLDS =
  'gov\\.bd|edu\\.bd|org\\.bd|com\\.bd|net\\.bd|bd|com|org|net|edu|gov|info|xyz|click|top|site|online|app|io|me|example|link|biz|live|shop|club|pro|cc|co|uk|us|ru|cn|tk|ml|ga|cf|gq|ly|gd|gl|gy|be|ee|do|at|onion|id|im|dev|cloud|tech|ai|sh|to|tv|ws|su|zip|mov|page|zone|pw|gg|is|it|so|vc|in|de|fr|nl|vip|work|fun|icu|cfd|sbs';
const BARE_DOMAIN_REGEX = new RegExp(
  String.raw`(?<![@a-zA-Z0-9._-])((?:xn--[a-z0-9-]+|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:xn--[a-z0-9-]+|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*\.(?:${BARE_DOMAIN_TLDS}))${URL_SUFFIX_PATTERN}(?![a-zA-Z0-9-])`,
  'gi'
);
// Matches non-ASCII or fullwidth/ideographic dot lookalikes (e.g., www。epassport。gov。bd or Cyrillic homographs)
const CONFUSABLE_DOT_REGEX = /[\u3002\uFF0E\uFF61\u06D4\uFE52]/g;
const UNICODE_DOMAIN_CONFUSABLE_REGEX = new RegExp(
  String.raw`[^\s"'<>()[\]]*[^\x00-\x7F][^\s"'<>()[\]]*\.(?:${BARE_DOMAIN_TLDS})\b`,
  'gi'
);
// Detects percent-encoded dots inside URL hostname authority (e.g., https://www%2eepassport.gov.bd/)
const ENCODED_AUTHORITY_DOT_REGEX = /^https?:\/\/[^/?#]*%2e/i;

function trimTrailingPunctuation(raw: string): string {
  return raw.replace(/[.,;:!?।]+$/g, '');
}

/**
 * Extracts explicit URLs, Markdown link targets, protocol-relative URLs,
 * www.* references, and bare domain strings from AI-generated prose.
 */
export function extractUrlsFromText(text: string): TextUrlCandidate[] {
  const candidates: TextUrlCandidate[] = [];
  const consumed = new Set<string>();

  const push = (raw: string, kind: TextUrlCandidate['kind']) => {
    const cleaned = trimTrailingPunctuation(raw.trim().replace(/^<+|>+$/g, ''));
    if (!cleaned) return;
    const key = `${kind}:${cleaned.toLowerCase()}`;
    if (consumed.has(key)) return;
    consumed.add(key);
    candidates.push({ raw: cleaned, kind });
  };

  // 1. Markdown links [label](target) — catches unsafe schemes like javascript: & data: and <url>
  MARKDOWN_LINK_REGEX.lastIndex = 0;
  for (let m = MARKDOWN_LINK_REGEX.exec(text); m !== null; m = MARKDOWN_LINK_REGEX.exec(text)) {
    push(m[1], 'markdown');
  }

  // Mask ONLY the markdown target URL so embedded title strings (e.g. [label](https://ok/ "https://evil.com"))
  // and link labels remain visible to downstream URL extraction.
  const withoutMdTargets = text.replace(MARKDOWN_LINK_REGEX, (full, target, trailing) => {
    const parenIdx = full.indexOf('(');
    const label = parenIdx >= 0 ? full.slice(0, parenIdx) : full;
    const titlePart = typeof trailing === 'string' && trailing.trim() ? ` ${trailing.trim()}` : '';
    return target ? `${label}${titlePart}` : label;
  });

  // 2. Explicit schemes (https:, http:, javascript:, data:, file:, vbscript:, ftp:)
  UNSAFE_OR_EXPLICIT_SCHEME_REGEX.lastIndex = 0;
  for (
    let m = UNSAFE_OR_EXPLICIT_SCHEME_REGEX.exec(withoutMdTargets);
    m !== null;
    m = UNSAFE_OR_EXPLICIT_SCHEME_REGEX.exec(withoutMdTargets)
  ) {
    push(m[0], 'scheme');
  }

  // Mask explicit scheme URLs before scanning bare domains
  const withoutSchemes = withoutMdTargets.replace(UNSAFE_OR_EXPLICIT_SCHEME_REGEX, ' ');

  // 3. Protocol-relative URLs (//evil.com/...)
  PROTOCOL_RELATIVE_REGEX.lastIndex = 0;
  for (
    let m = PROTOCOL_RELATIVE_REGEX.exec(withoutSchemes);
    m !== null;
    m = PROTOCOL_RELATIVE_REGEX.exec(withoutSchemes)
  ) {
    push(m[1], 'protocol_relative');
  }
  const withoutProtoRel = withoutSchemes.replace(PROTOCOL_RELATIVE_REGEX, ' ');

  // 4. www.* references (preserves optional :port, /path, ?query, #fragment)
  WWW_HOST_REGEX.lastIndex = 0;
  for (let m = WWW_HOST_REGEX.exec(withoutProtoRel); m !== null; m = WWW_HOST_REGEX.exec(withoutProtoRel)) {
    push(m[0], 'www');
  }
  const withoutWww = withoutProtoRel.replace(WWW_HOST_REGEX, ' ');

  // 5. Bare IP literals (127.0.0.1/admin, [::1]/admin)
  BARE_IP_REGEX.lastIndex = 0;
  for (let m = BARE_IP_REGEX.exec(withoutWww); m !== null; m = BARE_IP_REGEX.exec(withoutWww)) {
    push(m[1], 'bare_domain');
  }
  const withoutBareIp = withoutWww.replace(BARE_IP_REGEX, ' ');

  // 6. Bare domains (including shorteners, modern/cloud/abuse TLDs, unrelated .gov.bd, xn-- punycode)
  BARE_DOMAIN_REGEX.lastIndex = 0;
  for (let m = BARE_DOMAIN_REGEX.exec(withoutBareIp); m !== null; m = BARE_DOMAIN_REGEX.exec(withoutBareIp)) {
    push(m[1] + m[0].slice(m[1].length), 'bare_domain');
  }

  return candidates;
}

export interface GeneratedUrlVerificationResult {
  ok: boolean;
  checkedCount: number;
  rejected: Array<{ raw: string; kind: TextUrlCandidate['kind']; reason: string }>;
}

/**
 * Verifies every URL/link/domain embedded in AI-generated text strictly against
 * the matched service snapshot's official URLs (`sources[]`, `official_links[]`,
 * `office_info.website_url`).
 *
 * Pure structural parsing only — ZERO outbound network calls (zero SSRF risk).
 */
export function verifyGeneratedTextUrls(
  texts: string[],
  snapshotAllowedUrls: string[]
): GeneratedUrlVerificationResult {
  const allowedNormalizedUrls = new Set<string>();
  const allowedHostnames = new Set<string>();

  for (const rawAllowed of snapshotAllowedUrls) {
    const checked = validateAndNormalizeUrl(rawAllowed, { allowHttp: false, maxLength: 500 });
    if (!checked.ok) continue;
    if (hasNonAsciiOrPunycode(checked.hostname)) continue;
    if (isQuarantinedHost(checked.hostname)) continue;
    allowedNormalizedUrls.add(checked.url);
    allowedNormalizedUrls.add(checked.url.replace(/\/$/, ''));
    allowedHostnames.add(checked.hostname);
  }

  const rejected: GeneratedUrlVerificationResult['rejected'] = [];
  let checkedCount = 0;

  for (const text of texts) {
    if (!text) continue;
    // Detect fullwidth Latin / fullwidth/ideographic dots (e.g., www。epassport。gov。bd or ｗｗｗ．ｅｐａｓｓｐｏｒｔ．ｇｏｖ．ｂｄ)
    const nfkcText = text.normalize('NFKC');
    const hasConfusableDot = CONFUSABLE_DOT_REGEX.test(nfkcText);
    CONFUSABLE_DOT_REGEX.lastIndex = 0;
    const dotNormalizedForCheck = hasConfusableDot ? nfkcText.replace(CONFUSABLE_DOT_REGEX, '.') : nfkcText;
    const hasFullwidthOrConfusableLatin = /[\uFF01-\uFF5E\uFF61\u3002\u06D4\uFE52]/.test(text);

    if (hasConfusableDot || hasFullwidthOrConfusableLatin) {
      const suspiciousDotTokens = dotNormalizedForCheck.match(
        new RegExp(String.raw`[^\s"'<>()[\]]*\.(?:${BARE_DOMAIN_TLDS})\b${URL_SUFFIX_PATTERN}`, 'gi')
      );
      if (suspiciousDotTokens) {
        for (const bad of suspiciousDotTokens) {
          checkedCount += 1;
          rejected.push({
            raw: bad,
            kind: 'bare_domain',
            reason: 'Confusable Unicode dot or fullwidth Latin character in domain reference',
          });
        }
      }
    }

    UNICODE_DOMAIN_CONFUSABLE_REGEX.lastIndex = 0;
    const unicodeDomainMatches = dotNormalizedForCheck.match(UNICODE_DOMAIN_CONFUSABLE_REGEX);
    if (unicodeDomainMatches) {
      for (const bad of unicodeDomainMatches) {
        checkedCount += 1;
        rejected.push({
          raw: bad,
          kind: 'bare_domain',
          reason: 'Non-ASCII/homograph characters in domain reference',
        });
      }
    }

    const candidates = extractUrlsFromText(text);
    for (const candidate of candidates) {
      checkedCount += 1;
      const lowerRaw = candidate.raw.toLowerCase();

      // Reject percent-encoded dots inside URL hostname authority (e.g. https://www%2eepassport.gov.bd/)
      if (ENCODED_AUTHORITY_DOT_REGEX.test(candidate.raw)) {
        rejected.push({
          raw: candidate.raw,
          kind: candidate.kind,
          reason: 'Percent-encoded dot in URL hostname is not allowed',
        });
        continue;
      }

      // Reject unsafe schemes immediately
      if (/^(?:javascript|data|file|vbscript|ftp|blob|mailto):/.test(lowerRaw)) {
        rejected.push({ raw: candidate.raw, kind: candidate.kind, reason: 'Unsafe URL scheme' });
        continue;
      }
      if (candidate.kind === 'protocol_relative') {
        rejected.push({
          raw: candidate.raw,
          kind: candidate.kind,
          reason: 'Protocol-relative URL is not allowed',
        });
        continue;
      }
      if (lowerRaw.startsWith('http://')) {
        rejected.push({ raw: candidate.raw, kind: candidate.kind, reason: 'HTTPS is required' });
        continue;
      }

      if (candidate.kind === 'bare_domain' || candidate.kind === 'www') {
        const synthesized = `https://${candidate.raw}`;
        const parsedCheck = validateOfficialGovernmentUrl(synthesized, { allowedHostnames });
        if (!parsedCheck.ok || !parsedCheck.hostname) {
          rejected.push({
            raw: candidate.raw,
            kind: candidate.kind,
            reason: parsedCheck.reason || 'Domain not in matched service snapshot',
          });
          continue;
        }
        // If bare domain includes a port, path, query, or fragment, require exact URL match against snapshot
        const hasExtraComponent =
          candidate.raw.includes('/') ||
          candidate.raw.includes('?') ||
          candidate.raw.includes('#') ||
          /:(\d{1,5})(?:$|[/?#])/.test(candidate.raw);
        if (hasExtraComponent) {
          const normNoSlash = (parsedCheck.normalizedUrl ?? '').replace(/\/$/, '');
          if (
            !allowedNormalizedUrls.has(parsedCheck.normalizedUrl ?? '') &&
            !allowedNormalizedUrls.has(normNoSlash)
          ) {
            rejected.push({
              raw: candidate.raw,
              kind: candidate.kind,
              reason: 'URL port/path/query/fragment does not match verified snapshot URL verbatim',
            });
          }
        }
        continue;
      }

      // Explicit https:// URL or Markdown target
      const check = validateOfficialGovernmentUrl(candidate.raw, { allowedHostnames });
      if (!check.ok || !check.normalizedUrl) {
        rejected.push({
          raw: candidate.raw,
          kind: candidate.kind,
          reason: check.reason || 'URL failed strict allowlist check',
        });
        continue;
      }

      const normNoSlash = check.normalizedUrl.replace(/\/$/, '');
      if (!allowedNormalizedUrls.has(check.normalizedUrl) && !allowedNormalizedUrls.has(normNoSlash)) {
        rejected.push({
          raw: candidate.raw,
          kind: candidate.kind,
          reason: 'URL does not match any verified URL in the matched service snapshot',
        });
      }
    }
  }

  return { ok: rejected.length === 0, checkedCount, rejected };
}
