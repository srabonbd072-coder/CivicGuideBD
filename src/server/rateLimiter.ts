import crypto from 'crypto';
import type express from 'express';

export interface RateLimitRule {
  /** Maximum requests allowed within `windowMs`. */
  maxRequests: number;
  /** Rolling window duration in milliseconds. */
  windowMs: number;
  /** Optional short-burst cap (e.g., 5 requests / 10 seconds). */
  burstMax?: number;
  burstWindowMs?: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

/**
 * Pluggable store interface so this single-instance in-memory default can be
 * replaced by Redis/Memorystore if CivicGuide BD scales to multiple server replicas.
 */
export interface RateLimitStore {
  checkAndConsume(key: string, rule: RateLimitRule, nowMs: number): RateLimitCheckResult;
  size(): number;
  clear(): void;
}

interface BucketState {
  timestamps: number[];
  lastSeenMs: number;
}

/**
 * Bounded in-memory sliding-window store with automatic expiry & LRU-style eviction.
 * Keys must already be privacy-hashed (never raw client IP addresses).
 */
export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, BucketState>();
  private readonly maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = Math.max(100, maxEntries);
  }

  private evictIfNeeded(nowMs: number, maxWindowMs: number): void {
    if (this.buckets.size < this.maxEntries) return;
    // First pass: remove expired buckets
    for (const [k, state] of this.buckets.entries()) {
      if (nowMs - state.lastSeenMs >= maxWindowMs) {
        this.buckets.delete(k);
      }
    }
    // Second pass: if still full, evict oldest entries
    if (this.buckets.size >= this.maxEntries) {
      const toRemove = Math.max(1, Math.floor(this.maxEntries * 0.1));
      let removed = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        removed += 1;
        if (removed >= toRemove) break;
      }
    }
  }

  checkAndConsume(key: string, rule: RateLimitRule, nowMs: number): RateLimitCheckResult {
    const windowMs = Math.max(1000, rule.windowMs);
    const maxWindowMs = Math.max(windowMs, rule.burstWindowMs ?? 0);
    this.evictIfNeeded(nowMs, maxWindowMs);

    let state = this.buckets.get(key);
    if (!state) {
      state = { timestamps: [], lastSeenMs: nowMs };
      this.buckets.set(key, state);
    }

    // Prune timestamps outside the longest active window
    const cutoff = nowMs - maxWindowMs;
    const pruned = state.timestamps.filter((ts) => ts > cutoff);

    // Check rolling main window
    const mainCutoff = nowMs - windowMs;
    const mainHits = pruned.filter((ts) => ts > mainCutoff);
    if (mainHits.length >= rule.maxRequests) {
      const oldestMain = mainHits[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldestMain + windowMs - nowMs) / 1000));
      state.timestamps = pruned;
      state.lastSeenMs = nowMs;
      return {
        allowed: false,
        limit: rule.maxRequests,
        remaining: 0,
        retryAfterSec,
      };
    }

    // Check optional short burst window
    if (rule.burstMax && rule.burstWindowMs) {
      const burstCutoff = nowMs - rule.burstWindowMs;
      const burstHits = pruned.filter((ts) => ts > burstCutoff);
      if (burstHits.length >= rule.burstMax) {
        const oldestBurst = burstHits[0] ?? nowMs;
        const retryAfterSec = Math.max(1, Math.ceil((oldestBurst + rule.burstWindowMs - nowMs) / 1000));
        state.timestamps = pruned;
        state.lastSeenMs = nowMs;
        return {
          allowed: false,
          limit: rule.burstMax,
          remaining: 0,
          retryAfterSec,
        };
      }
    }

    pruned.push(nowMs);
    state.timestamps = pruned;
    state.lastSeenMs = nowMs;
    return {
      allowed: true,
      limit: rule.maxRequests,
      remaining: Math.max(0, rule.maxRequests - (mainHits.length + 1)),
      retryAfterSec: 0,
    };
  }

  size(): number {
    return this.buckets.size;
  }

  clear(): void {
    this.buckets.clear();
  }
}

export type TrustProxySetting = boolean | number | string;

export interface RateLimiterOptions {
  /**
   * Explicit Express trust proxy setting (prefer an integer hop count such as 1
   * behind a single known append-only reverse proxy like Cloud Run).
   * When false/0, forwarding headers are strictly ignored and req.socket.remoteAddress is used.
   * Never blindly trust leftmost X-Forwarded-For entries.
   */
  trustProxy?: TrustProxySetting;
  /** Optional shared store implementation. Defaults to bounded in-memory sliding window. */
  store?: RateLimitStore;
  /** Optional clock override for deterministic unit testing. */
  now?: () => number;
  /** Optional per-process ephemeral salt override (default: crypto.randomBytes(32)). */
  ephemeralSalt?: string;
}

export interface TieredRateLimitConfig {
  assistant: RateLimitRule;
  reason: RateLimitRule;
  knowledgeBase: RateLimitRule;
  preParse: RateLimitRule;
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Resolves TRUST_PROXY safely without ever enabling Express's unsafe `trust proxy: true`
 * wildcard (which trusts every client-supplied X-Forwarded-For entry).
 * - Unset / '0' / 'false' => false (direct socket IP only)
 * - '1'..'5' => exact integer hop count from the right (safe behind append-only proxies)
 * - 'true' => 1 hop (safe default for single managed reverse proxy)
 */
export function resolveTrustProxySetting(raw: TrustProxySetting | undefined): number | false {
  if (raw === undefined || raw === false || raw === 0) return false;
  if (raw === true) return 1;
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1) return false;
    return Math.min(raw, 5);
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized === '0' || normalized === 'false' || normalized === 'off') {
    return false;
  }
  if (normalized === 'true' || normalized === 'on') return 1;
  if (/^\d+$/.test(normalized)) {
    const hops = Number.parseInt(normalized, 10);
    return hops >= 1 ? Math.min(hops, 5) : false;
  }
  // Reject arbitrary unverified strings safely rather than trusting unknown headers
  return false;
}

export function getDefaultRateLimitConfig(): TieredRateLimitConfig {
  return {
    assistant: {
      maxRequests: parsePositiveIntEnv('RATE_LIMIT_ASSISTANT_MAX', 15),
      windowMs: parsePositiveIntEnv('RATE_LIMIT_ASSISTANT_WINDOW_MS', 60_000),
      burstMax: parsePositiveIntEnv('RATE_LIMIT_ASSISTANT_BURST_MAX', 5),
      burstWindowMs: parsePositiveIntEnv('RATE_LIMIT_ASSISTANT_BURST_WINDOW_MS', 10_000),
    },
    reason: {
      maxRequests: parsePositiveIntEnv('RATE_LIMIT_REASON_MAX', 40),
      windowMs: parsePositiveIntEnv('RATE_LIMIT_REASON_WINDOW_MS', 60_000),
    },
    knowledgeBase: {
      maxRequests: parsePositiveIntEnv('RATE_LIMIT_KB_MAX', 60),
      windowMs: parsePositiveIntEnv('RATE_LIMIT_KB_WINDOW_MS', 60_000),
    },
    preParse: {
      maxRequests: parsePositiveIntEnv('RATE_LIMIT_PREPARSE_MAX', 120),
      windowMs: parsePositiveIntEnv('RATE_LIMIT_PREPARSE_WINDOW_MS', 60_000),
    },
  };
}

/**
 * Resolves the client IP safely for rate-limit bucketing (never authentication/identity).
 * - When trustProxy is enabled (integer hops >= 1), uses Express's computed `req.ip`,
 *   which strips exactly N trusted hops from the RIGHT side of X-Forwarded-For so
 *   attacker-controlled leftmost entries are ignored behind append-only proxies.
 * - Never parses raw `x-forwarded-for` leftmost entries manually.
 * - When trustProxy is disabled, strictly uses `req.socket.remoteAddress`.
 */
export function extractClientIp(req: express.Request, trustProxy: number | false): string {
  if (trustProxy !== false && typeof req.ip === 'string' && req.ip.trim().length > 0) {
    return req.ip.trim().slice(0, 64);
  }
  const socketIp = req.socket?.remoteAddress;
  if (typeof socketIp === 'string' && socketIp.trim().length > 0) {
    return socketIp.trim().slice(0, 64);
  }
  return 'unknown-client';
}

export function hashClientKey(rawIp: string, salt: string, bucketPrefix: string): string {
  const digest = crypto.createHash('sha256').update(`${salt}:${rawIp}`).digest('hex').slice(0, 16);
  return `${bucketPrefix}:${digest}`;
}

/**
 * Creates a privacy-preserving Express rate-limiting middleware.
 * - Zero raw IP addresses retained or logged.
 * - Returns HTTP 429 with Retry-After header and bilingual JSON error message.
 * - NOTE: IP-based rate limiting is abuse mitigation, NOT user identity/authentication.
 * - NOTE: Default InMemoryRateLimitStore is single-instance only (see Stage 3C docs).
 */
export function createRateLimitMiddleware(
  bucketPrefix: string,
  rule: RateLimitRule,
  options: RateLimiterOptions = {}
): express.RequestHandler {
  const trustProxy = resolveTrustProxySetting(options.trustProxy ?? process.env.TRUST_PROXY);
  const store = options.store ?? new InMemoryRateLimitStore();
  const now = options.now ?? (() => Date.now());
  const salt = options.ephemeralSalt ?? crypto.randomBytes(32).toString('hex');

  return (req, res, next) => {
    const rawIp = extractClientIp(req, trustProxy);
    const key = hashClientKey(rawIp, salt, bucketPrefix);
    const result = store.checkAndConsume(key, rule, now());

    res.setHeader('RateLimit-Limit', String(result.limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: `অনুরোধের সীমা অতিক্রম করেছে। ${result.retryAfterSec} সেকেন্ড পর আবার চেষ্টা করুন। / Too many requests. Please retry in ${result.retryAfterSec}s.`,
        code: 'RATE_LIMITED',
        retryAfterSec: result.retryAfterSec,
      });
      return;
    }

    next();
  };
}
