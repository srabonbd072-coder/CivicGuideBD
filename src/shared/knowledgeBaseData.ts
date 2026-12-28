import applicationStepsJson from '../data/knowledge-base/application_steps.json' with { type: 'json' };
import documentsJson from '../data/knowledge-base/documents.json' with { type: 'json' };
import eligibilityRulesJson from '../data/knowledge-base/eligibility_rules.json' with { type: 'json' };
import faqsJson from '../data/knowledge-base/faqs.json' with { type: 'json' };
import governmentOfficesJson from '../data/knowledge-base/government_offices.json' with { type: 'json' };
import governmentServicesJson from '../data/knowledge-base/government_services.json' with { type: 'json' };
import officialSourcesJson from '../data/knowledge-base/official_sources.json' with { type: 'json' };
import type {
  ApplicationStep,
  DocumentItem,
  EligibilityRule,
  GovernmentOffice,
  GovernmentService,
  OfficialSource,
  ServiceFAQ,
} from './types.ts';

export const KNOWLEDGE_BASE_VERSION = '2026-12-01';
export const SEED_VERIFIED_DATE = KNOWLEDGE_BASE_VERSION;

export const OFFICIAL_SOURCES: readonly OfficialSource[] =
  officialSourcesJson as OfficialSource[];

export const GOVERNMENT_OFFICES: readonly GovernmentOffice[] =
  governmentOfficesJson as GovernmentOffice[];

export const DOCUMENTS: readonly DocumentItem[] =
  documentsJson as DocumentItem[];

export const ELIGIBILITY_RULES: readonly EligibilityRule[] =
  eligibilityRulesJson as EligibilityRule[];

export const APPLICATION_STEPS: readonly ApplicationStep[] =
  applicationStepsJson as ApplicationStep[];

export const GOVERNMENT_SERVICES: readonly GovernmentService[] =
  governmentServicesJson as GovernmentService[];

export const SERVICE_FAQS: readonly ServiceFAQ[] = faqsJson as ServiceFAQ[];

export function getRawRepositoryCollections() {
  return {
    government_services: structuredClone(GOVERNMENT_SERVICES),
    documents: structuredClone(DOCUMENTS),
    government_offices: structuredClone(GOVERNMENT_OFFICES),
    official_sources: structuredClone(OFFICIAL_SOURCES),
    eligibility_rules: structuredClone(ELIGIBILITY_RULES),
    application_steps: structuredClone(APPLICATION_STEPS),
    faqs: structuredClone(SERVICE_FAQS),
  };
}
