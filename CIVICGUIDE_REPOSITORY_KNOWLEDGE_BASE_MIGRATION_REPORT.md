# CivicGuide BD — Repository Knowledge Base Migration Report

## Empirical Status of Pre-Migration Live Firestore
Prior to removing Firebase, the live Firestore database (`ayanapp-c6260` / `ai-studio-civicguidebdo2-1efbf0a3-d198-4877-84f1-faaed0c4e0e2`) was queried read-only via Firestore REST `documents:runQuery` and `/api/knowledge-base` after rules deployment.
- **Finding:** All 7 live Firestore collections contained **0 documents** (`dataSource: "firestore_empty"`).
- **Conclusion:** Zero live Firestore records were lost during migration. All structured verified/pending records originated from the repository's canonical seed dataset (`src/shared/knowledgeBaseSeed.ts`).

## Migrated Repository-Managed Structure (`src/data/knowledge-base/`)
All 7 collections (68 total records) were exported verbatim into version-controlled JSON files and are loaded via `src/shared/knowledgeBaseData.ts`:

| Collection File | Record Count | Schema Validation | Notes |
|---|---:|---|---|
| `src/data/knowledge-base/government_services.json` | 6 | 0 invalid | 5 `verified`, 1 `pending` |
| `src/data/knowledge-base/documents.json` | 14 | 0 invalid | Referenced cleanly by services/rules |
| `src/data/knowledge-base/government_offices.json` | 6 | 0 invalid | All HTTPS `.gov.bd` URLs |
| `src/data/knowledge-base/official_sources.json` | 7 | 0 invalid | 6 `verified`, 1 `pending` (`src-bd-portal`) |
| `src/data/knowledge-base/eligibility_rules.json` | 9 | 0 invalid | All `service_id` & `source_id` refs valid |
| `src/data/knowledge-base/application_steps.json` | 20 | 0 invalid | All `service_id` refs valid; optional URLs HTTPS `.gov.bd` |
| `src/data/knowledge-base/faqs.json` | 6 | 0 invalid | Platform + service-specific FAQs |
| **Total** | **68** | **0 invalid** | **100% referential integrity** |

## Service Verification & Uncertainty Preservation
No missing government data (fees, timelines, rules) was fabricated or silently filled in:

| Service ID | `verification_status` | `last_verified` | `fees.status` | `processing_time.status` |
|---|---|---|---|---|
| `birth-reg-correction` | `verified` | `2026-12-01` | `pending` | `pending` |
| `nid-correction` | `verified` | `2026-12-01` | `pending` | `pending` |
| `new-passport` | `verified` | `2026-12-01` | `pending` | `pending` |
| `police-clearance` | `verified` | `2026-12-01` | `pending` | `pending` |
| `trade-license` | `pending` | `2026-11-15` | `unknown` | `unknown` |
| `land-mutation` | `verified` | `2026-11-20` | `pending` | `pending` |

## Known Migration Gaps (Not Yet Ingested)
- Earlier Stage 2 research reports in workspace/artifact history reference additional planned services and unverified/conflicting updates (e.g., broader 15-service coverage matrix, PCC Dec 21, 2026 fee notice `৳1,500 + 15% VAT = ৳1,725` with internal conflict, Ministry of Land manuals).
- Those items were **not** fabricated or merged into the 68 structured JSON records during this Firebase-removal migration. They remain candidates for future reviewed Pull Requests into `src/data/knowledge-base/*.json`.

## Integrity & Serverless Safety Guarantees
- **Deep cloning per read:** `RepositoryKnowledgeAdapter` calls `structuredClone` on every collection read, preventing cross-request mutation in long-lived Node servers or warm Vercel serverless containers.
- **Zero runtime filesystem writes:** All JSON files are statically imported at build time.
- **Fail-closed validation:** `KnowledgeRepository` validates every record against `src/shared/knowledgeValidators.ts` (strict field allowlists, ISO date checks, HTTPS-only `.gov.bd` hostnames, Unicode/punycode rejection, redirect parameter checks, quarantine checks).
- **Empty/invalid/failure differentiation:** Returns `repository_empty` or `repository_invalid` when zero valid services exist, and throws HTTP `503` `KNOWLEDGE_BASE_UNAVAILABLE` if an injected adapter fails.
