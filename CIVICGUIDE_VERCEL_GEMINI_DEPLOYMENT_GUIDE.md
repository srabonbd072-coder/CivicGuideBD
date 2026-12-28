# CivicGuide BD — Vercel + Google Gemini Deployment Guide

CivicGuide BD now runs on **Vercel** with **Google Gemini API** (server-side only) and a **repository-managed Knowledge Base**. Zero Firebase accounts, Firestore databases, or Firebase environment variables are required.

## 1. Prerequisites
- A Git repository (GitHub, GitLab, or Bitbucket) containing this project.
- A Vercel account connected to the repository.
- (Optional but recommended for natural RAG phrasing) A Google Gemini API key. If omitted, `/api/assistant` transparently returns deterministic rule-engine guidance with zero errors.

## 2. Environment Variables (Vercel Project Settings)
Configure under **Project Settings → Environment Variables** (never prefix secrets with `VITE_`):

| Variable | Required | Scope | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | Optional (recommended) | Server-only (Production & Preview) | Enables Gemini `interactions.create` (`model: 'gemini-helium'`, `store: false`) RAG phrasing inside `/api/assistant` |
| `TRUST_PROXY` | Optional (Express only) | Server-only | Integer hop count `1`–`5` when running `server.ts` behind a reverse proxy (unused by Vercel functions) |
| `RATE_LIMIT_ASSISTANT_MAX` | Optional | Server-only | Override `/api/assistant` requests per window (default `15`) |
| `RATE_LIMIT_ASSISTANT_WINDOW_MS` | Optional | Server-only | Override window ms (default `60000`) |
| `RATE_LIMIT_REASON_MAX` | Optional | Server-only | Override `/api/reason` requests per window (default `40`) |
| `RATE_LIMIT_KB_MAX` | Optional | Server-only | Override `/api/knowledge-base` requests per window (default `60`) |

No `FIREBASE_*`, `VITE_FIREBASE_*`, or `firebase-applet-config.json` variables or files are used.

## 3. Vercel Configuration (`vercel.json`)
Already included at the repository root:
- **Framework:** `vite`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **SPA Rewrite:** Rewrites `/((?!api/).*)` to `/index.html` while keeping `/api/*` routed to Vercel serverless functions:
  - `GET /api/health` → `api/health.ts`
  - `GET /api/knowledge-base` → `api/knowledge-base.ts`
  - `POST /api/reason` → `api/reason.ts`
  - `POST /api/assistant` → `api/assistant.ts`
- **Security Headers:** `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin` on `/api/*`.

## 4. Deploy Steps
1. Commit and push all repository changes to your Git provider.
2. Import the repository in Vercel.
3. Verify Vercel detects **Vite** (`buildCommand: npm run build`, `outputDirectory: dist`).
4. Add `GEMINI_API_KEY` in Vercel Environment Variables (server-side only).
5. Trigger deployment.
6. Verify live endpoints after deployment:
   - `GET https://<your-domain>/api/health` → expect `{"ok":true,"service":"CivicGuide BD API","knowledgeBase":"repository","firebaseRequired":false,"geminiConfigured":true}` (or `false` if no key set).
   - `GET https://<your-domain>/api/knowledge-base` → expect HTTP `200`, `services.length === 6`, `meta.dataSource === "repository"`, `meta.skippedInvalidCount === 0`.
   - Open `/`, `/services`, `/assistant`, `/knowledge-base`, and `/admin` in a browser and verify zero console errors.

## 5. Updating Government Knowledge Base Data
Because runtime writes and public Admin write endpoints were removed:
1. Open `/admin` → **JSON Validator** tab to validate a draft record against strict allowlists, schema rules, `.gov.bd` HTTPS safety, duplicate IDs, and reference integrity.
2. Edit the corresponding file under `src/data/knowledge-base/*.json`.
3. Run verification locally:
   - `npm run lint` (`tsc --noEmit`)
   - `npx tsx tests/firebaseRemovalAndVercel.test.ts`
   - `npm run build`
4. Open a Pull Request for review; Git history provides the complete immutable audit trail.
5. Merging deploys the updated Knowledge Base automatically via Vercel.

## 6. Scaling Note on Rate Limiting
- `api/_utils.ts` uses a privacy-hashed in-memory sliding-window store (`InMemoryRateLimitStore`). On Vercel serverless, state is per warm container instance rather than globally shared across concurrent regions.
- For strict global rate limiting at high traffic, swap `InMemoryRateLimitStore` for a shared Redis-compatible store (e.g., Upstash Redis / Vercel KV).
