import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import {
  getDefaultRateLimitConfig,
  hashClientKey,
  InMemoryRateLimitStore,
  type RateLimitRule,
} from '../src/server/rateLimiter.ts';

export type VercelRequestLike = IncomingMessage & {
  body?: unknown;
  query?: Record<string, string | string[]>;
};

export type VercelResponseLike = ServerResponse & {
  status?: (code: number) => VercelResponseLike;
  json?: (body: unknown) => void;
};

const MAX_BODY_BYTES = 64 * 1024;
const sharedStore = new InMemoryRateLimitStore();
const ephemeralSalt = crypto.randomBytes(32).toString('hex');

export function sendJson(
  res: VercelResponseLike,
  statusCode: number,
  body: unknown,
  headers?: Record<string, string>
): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', headers?.['Cache-Control'] ?? 'no-store');
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      res.setHeader(k, v);
    }
  }
  const statusFn = res.status;
  const jsonFn = res.json;
  if (typeof statusFn === 'function' && typeof jsonFn === 'function') {
    statusFn.call(res, statusCode).json?.(body);
    return;
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(body));
}

function getClientKey(req: IncomingMessage, bucket: string): string {
  // Prefer Vercel's trusted rightmost hop / socket IP; never parse untrusted leftmost chains blindly.
  const forwarded = req.headers['x-forwarded-for'];
  let ip = req.socket?.remoteAddress || 'unknown-client';
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    const parts = forwarded.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) {
      ip = parts[parts.length - 1].slice(0, 64);
    }
  }
  return hashClientKey(ip, ephemeralSalt, bucket);
}

export function enforceServerlessRateLimit(
  req: VercelRequestLike,
  res: VercelResponseLike,
  bucket: keyof ReturnType<typeof getDefaultRateLimitConfig>,
  ruleOverride?: RateLimitRule
): boolean {
  const defaults = getDefaultRateLimitConfig();
  const rule = ruleOverride ?? defaults[bucket];
  const key = getClientKey(req, bucket);
  const result = sharedStore.checkAndConsume(key, rule, Date.now());
  res.setHeader('RateLimit-Limit', String(result.limit));
  res.setHeader('RateLimit-Remaining', String(result.remaining));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    sendJson(res, 429, {
      error: `অনুরোধের সীমা অতিক্রম করেছে। ${result.retryAfterSec} সেকেন্ড পর আবার চেষ্টা করুন। / Too many requests. Please retry in ${result.retryAfterSec}s.`,
      code: 'RATE_LIMITED',
      retryAfterSec: result.retryAfterSec,
    });
    return false;
  }
  return true;
}

export async function readJsonBodySafe(
  req: VercelRequestLike
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; code: string; error: string }> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        return {
          ok: false,
          status: 413,
          code: 'PAYLOAD_TOO_LARGE',
          error: 'Request payload is too large.',
        };
      }
      try {
        return { ok: true, data: JSON.parse(req.body) };
      } catch {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_JSON',
          error: 'Malformed JSON request body.',
        };
      }
    }
    return { ok: true, data: req.body };
  }

  return await new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (
      val: { ok: true; data: unknown } | { ok: false; status: number; code: string; error: string }
    ) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        finish({
          ok: false,
          status: 413,
          code: 'PAYLOAD_TOO_LARGE',
          error: 'Request payload is too large.',
        });
        req.destroy();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        finish({ ok: true, data: {} });
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        finish({ ok: true, data: JSON.parse(text) });
      } catch {
        finish({
          ok: false,
          status: 400,
          code: 'INVALID_JSON',
          error: 'Malformed JSON request body.',
        });
      }
    });

    req.on('error', () => {
      finish({
        ok: false,
        status: 400,
        code: 'INVALID_JSON',
        error: 'Unable to read request body.',
      });
    });
  });
}
