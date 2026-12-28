/**
 * Backward-compatible re-exports pointing to the authoritative
 * repository-managed JSON Knowledge Base (`src/data/knowledge-base/*.json`).
 */
export {
  APPLICATION_STEPS,
  DOCUMENTS,
  ELIGIBILITY_RULES,
  GOVERNMENT_OFFICES,
  GOVERNMENT_SERVICES,
  KNOWLEDGE_BASE_VERSION,
  OFFICIAL_SOURCES,
  SEED_VERIFIED_DATE,
  SERVICE_FAQS,
  getRawRepositoryCollections,
} from './knowledgeBaseData.ts';
