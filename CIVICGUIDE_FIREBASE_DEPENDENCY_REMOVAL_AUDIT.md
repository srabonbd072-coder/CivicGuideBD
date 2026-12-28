# CivicGuide BD — Firebase Dependency Removal Audit

## Removed Packages (`package.json`)
| Package | Type | Previous Version | Status | Replacement |
|---|---|---|---|---|
| `firebase` | runtime dependency | `^13.5.1` | Removed | Repository-managed JSON store + `fetch('/api/knowledge-base')` |
| `@firebase/eslint-plugin-security-rules` | dev dependency | `^0.0.2` | Removed | Removed alongside `firestore.rules` |
| `firebase-admin` | — | Not installed | Confirmed absent | None needed |

Retained AI dependency:
- `@google/genai` (`^2.4.0`) — server-side only via `process.env.GEMINI_API_KEY` (`store: false`).

## Deleted Firebase Files & Configs
| Path | Previous Purpose | Disposition |
|---|---|---|
| `src/lib/firebase.ts` | Client Firebase app, Auth, Firestore initialization & error helper | Deleted |
| `src/contexts/AuthContext.tsx` | Google Sign-In & Firestore Admin profile/RBAC context | Deleted |
| `src/components/AdminCollectionEditors.tsx` | Firestore CRUD modal editors | Deleted |
| `firebase-applet-config.json` | Firebase project/database/client config | Deleted |
| `firebase-blueprint.json` | Firestore schema blueprint | Deleted (replaced by `src/shared/knowledgeValidators.ts` allowlists) |
| `firebase.json` | Firebase CLI & emulator configuration | Deleted (replaced by `vercel.json`) |
| `firestore.rules` | Firestore security rules | Deleted |
| `firestore.rules.test.ts` | Firestore rules unit tests | Deleted |
| `tests/firestore.rules.emulator.test.mjs` | Firestore emulator tests | Deleted |
| `.github/workflows/firestore-rules-ci.yml` | CI workflow for Firestore rules | Deleted |
| `security_spec.md` | Firestore rules TDD specification | Deleted |

## Refactored Runtime Files
| Path | Previous Firebase Dependency | New Implementation |
|---|---|---|
| `src/server/knowledgeRepository.ts` | `FirestoreRestAdapter`, `loadFirebaseAppletConfig`, `FIREBASE_*` env vars, `firestore.googleapis.com` URLs | `RepositoryKnowledgeAdapter` reading deep-cloned static JSON imports |
| `src/shared/knowledgeValidators.ts` | `firestore`, `firestore_empty`, `firestore_invalid`, `dev_seed_fallback` labels | `repository`, `repository_empty`, `repository_invalid` |
| `src/contexts/KnowledgeBaseContext.tsx` | `firebase/firestore`, `useAuth`, CRUD mutations, `seedKnowledgeBase`, `writeAuditLog` | Read-only client fetching `GET /api/knowledge-base` with schema validation |
| `src/pages/AdminDashboardPage.tsx` | Firestore queries, Google sign-in, runtime CRUD/seed, `citizen_questions`, `knowledge_base_audit_logs` | Read-only Repository Governance & PR Draft JSON Validation Console |
| `src/App.tsx` | `<AuthProvider>` wrapper | Removed |
| `src/shared/types.ts` | `AuditLogEntry`, `CitizenQuestionEntry` | Removed |
| `eslint.config.js` | `@firebase/eslint-plugin-security-rules` | Clean config ignoring `dist/` and `node_modules/` |
| `.env.example` | AI Studio defaults | Server-only `GEMINI_API_KEY`, optional `TRUST_PROXY` and rate-limit overrides |

## Static Dependency Verification
- Automated test `FR-02` in `tests/firebaseRemovalAndVercel.test.ts` scanned `src/`, `api/`, `server.ts`, and `eslint.config.js` for:
  - `firebase/app`, `firebase/auth`, `firebase/firestore`, `firebase-admin`, `firestore.googleapis.com`, `firebase-applet-config`, `VITE_FIREBASE`, `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID`
  - **Result:** 0 matches found.
- Built bundle scan (`grep -rnIE 'firebase|firestore|GEMINI_API_KEY|firebase-applet-config|firestore\.googleapis\.com' dist/`):
  - **Result:** `CLEAN_BUNDLE_NO_FIREBASE_OR_SECRETS`.
- Note: The only intentional runtime mention of Firebase is the boolean field `firebaseRequired: false` in `/api/health` (`src/server/assistantService.ts`).

## Cloud Resources (Untouched)
- Firebase project `ayanapp-c6260` and Firestore database `ai-studio-civicguidebdo2-1efbf0a3-d198-4877-84f1-faaed0c4e0e2` were left completely untouched per scope rules.
- If the user wishes to decommission the cloud project later, they can disable/delete it manually in the Firebase Console.
