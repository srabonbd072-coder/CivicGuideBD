# CivicGuide BD — Firebase Removal & Vercel-Native AI Migration Implementation Report

**Final Verdict:** `PASS WITH LIMITATIONS — FIREBASE REMOVED, DOCUMENTED FUNCTIONALITY GAPS`  
**Target Architecture:** Vercel (Vite SPA + Node.js Serverless `/api/*`) + Google Gemini API (server-side only via `GEMINI_API_KEY`) + Repository-Managed JSON Knowledge Base (`src/data/knowledge-base/*.json`)  
**Production Cloud Firebase Safety:** Production Firestore project `ayanapp-c6260` and database `ai-studio-civicguidebdo2-1efbf0a3-d198-4877-84f1-faaed0c4e0e2` were **not** modified, deleted, or revoked.

## Summary of Changes

1. **Repository-Managed Knowledge Base (`src/data/knowledge-base/` & `src/shared/knowledgeBaseData.ts`):**
   - Exported all 7 Knowledge Base collections (68 verified/pending records) into version-controlled JSON files under `src/data/knowledge-base/`.
   - Enabled `"resolveJsonModule": true` in `tsconfig.json` and loaded JSON statically via ES `with { type: 'json' }` imports inside `src/shared/knowledgeBaseData.ts`.
   - Replaced duplicated seed arrays in `src/shared/knowledgeBaseSeed.ts` with backward-compatible re-exports from `./knowledgeBaseData.ts`.
   - Replaced `FirestoreRestAdapter`, `loadFirebaseAppletConfig`, and `FIREBASE_*` env lookups in `src/server/knowledgeRepository.ts` with stateless `RepositoryKnowledgeAdapter`, returning deep-cloned records (`structuredClone`) per invocation so Vercel serverless functions never share mutable global state.
   - Updated `KnowledgeDataSource` in `src/shared/knowledgeValidators.ts` to `'repository' | 'repository_empty' | 'repository_invalid'`.

2. **Shared Stateless Backend & Vercel Serverless Routes (`src/server/assistantService.ts`, `api/*.ts`, `vercel.json`):**
   - Extracted `/api/health`, `/api/knowledge-base`, `/api/reason`, and `/api/assistant` business logic into `src/server/assistantService.ts`.
   - Preserved layered PII masking (`protectUserTextSafe`), deterministic rule matching, Stage 4B clarification/freshness/missing-info/evidence tracking, Gemini `store: false`, post-generation URL allowlist validation, and numeric grounding rejection.
   - Kept Express `server.ts` for local dev (`tsx server.ts`) and optional Node hosting while adding Vercel serverless handlers:
     - `api/_utils.ts` (bounded 64 KB body parsing, privacy-hashed in-memory rate limiting, `nosniff`, `Cache-Control`)
     - `api/health.ts` (returns `{ ok: true, service: 'CivicGuide BD API', knowledgeBase: 'repository', firebaseRequired: false, geminiConfigured }`)
     - `api/knowledge-base.ts`
     - `api/reason.ts`
     - `api/assistant.ts`
   - Added `vercel.json` configuring Vite build (`dist/`), SPA rewrite excluding `/api/*`, and security headers.

3. **Frontend & Admin Governance Console (`src/App.tsx`, `src/contexts/KnowledgeBaseContext.tsx`, `src/pages/AdminDashboardPage.tsx`):**
   - Removed `AuthProvider` from `src/App.tsx`.
   - Refactored `src/contexts/KnowledgeBaseContext.tsx` to read solely from `GET /api/knowledge-base` with schema validation and race-safe request tracking (`requestIdRef`).
   - Replaced Firebase Auth / Firestore CRUD / Seeding / legacy `citizen_questions` / `knowledge_base_audit_logs` in `src/pages/AdminDashboardPage.tsx` with a **truthful read-only Repository Governance & Draft JSON Validation Console** featuring:
     - KPI summary and collection metadata (`dataSource: 'repository'`, `fetchedAt`, `skippedInvalidCount`)
     - Inspection tables for all 7 collections with dependency checks (`getDocumentDependents`, `getOfficeDependents`, `getSourceDependents`)
     - Collection JSON export buttons
     - Interactive PR Draft JSON Validator (`validateStrictWriteKeys`, entity schema validators, `validateAdminOfficialUrl`, duplicate ID & missing reference checks)
   - Updated error/empty-state wording in `src/components/KnowledgeBaseErrorBanner.tsx`, `src/pages/ServicesDirectoryPage.tsx`, and comments in `src/server/reasoningEngine.ts`, `src/shared/adminGovernance.ts`, and `src/shared/chatPersistence.ts`.
   - Removed unused `AuditLogEntry` and `CitizenQuestionEntry` interfaces from `src/shared/types.ts`.

4. **Complete Firebase Deletion & Hygiene:**
   - Removed `firebase` and `@firebase/eslint-plugin-security-rules` from `package.json` and synced dependencies (`install_applet_dependencies`).
   - Deleted `src/lib/firebase.ts`, `src/contexts/AuthContext.tsx`, `src/components/AdminCollectionEditors.tsx`, `firebase-applet-config.json`, `firebase-blueprint.json`, `firebase.json`, `firestore.rules`, `firestore.rules.test.ts`, `tests/firestore.rules.emulator.test.mjs`, `.github/workflows/firestore-rules-ci.yml`, and `security_spec.md`.
   - Updated `eslint.config.js` and `.env.example` (zero Firebase env vars; server-only `GEMINI_API_KEY`).

## Documented Limitations & Gaps
- **No runtime database CRUD/RBAC:** Knowledge Base changes now occur through validated JSON edits committed via Git Pull Request and deployed via Vercel. No public write endpoints exist.
- **No chat or question persistence:** Conversations remain strictly transient in-memory only (`store: false` on Gemini calls; only `civicguide_lang` is stored in `localStorage`).
- **Uningested Stage 2 research:** Only the 68 structured records already in the repository seed were migrated; additional Stage 2 researched services and conflicting notices were intentionally not fabricated or silently inserted.
- **Deployment & distributed rate limiting:** Live Vercel deployment tests have not been executed yet. Built-in rate limiting uses bounded per-instance memory; high-scale multi-instance production deployments should attach a shared store (e.g., Upstash Redis / Vercel KV).
