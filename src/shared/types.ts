export type Language = 'bn' | 'en';

export type VerificationStatus = 'verified' | 'pending' | 'outdated';

export type ServiceCategory =
  | 'identity'
  | 'birth_civil'
  | 'passport_immigration'
  | 'education'
  | 'land'
  | 'business'
  | 'social_welfare'
  | 'police_security';

export type ApplicationMethod = 'online' | 'in_person' | 'hybrid';

export interface GovernmentOffice {
  id: string;
  name_bn: string;
  name_en: string;
  jurisdiction_bn: string;
  jurisdiction_en: string;
  website_url: string;
  helpline?: string;
}

export interface OfficialSource {
  id: string;
  title_bn: string;
  title_en: string;
  authority_bn: string;
  authority_en: string;
  url: string;
  last_verified: string;
  status: VerificationStatus;
}

export interface DocumentItem {
  id: string;
  name_bn: string;
  name_en: string;
  description_bn: string;
  description_en: string;
  mandatory: boolean;
  notes_bn?: string;
  notes_en?: string;
}

export interface EligibilityRule {
  id: string;
  service_id: string;
  code: string;
  title_bn: string;
  title_en: string;
  condition_expression: string;
  conditions: Record<string, string | boolean>;
  outcome_bn: string;
  outcome_en: string;
  applies_to_bn: string;
  applies_to_en: string;
  required_document_ids: string[];
  recommended_next_action_bn: string;
  recommended_next_action_en: string;
  priority: number;
  source_id: string;
}

export interface ApplicationStep {
  id: string;
  service_id: string;
  step_number: number;
  title_bn: string;
  title_en: string;
  description_bn: string;
  description_en: string;
  channel: ApplicationMethod;
  optional_url?: string;
}

export interface ServiceFeeInfo {
  status: VerificationStatus | 'unknown';
  summary_bn: string;
  summary_en: string;
  details_bn?: string[];
  details_en?: string[];
  source_id?: string;
}

export interface ProcessingTimeInfo {
  status: VerificationStatus | 'unknown';
  summary_bn: string;
  summary_en: string;
}

export interface ServiceFAQ {
  id: string;
  service_id: string;
  question_bn: string;
  question_en: string;
  answer_bn: string;
  answer_en: string;
  source_id?: string;
}

export interface GovernmentService {
  id: string;
  name_bn: string;
  name_en: string;
  short_title_bn: string;
  short_title_en: string;
  category: ServiceCategory;
  description_bn: string;
  description_en: string;
  keywords: string[];
  application_method: ApplicationMethod;
  office_id: string;
  official_url: string;
  source_ids: string[];
  required_document_ids: string[];
  eligibility_summary_bn: string[];
  eligibility_summary_en: string[];
  fees: ServiceFeeInfo;
  processing_time: ProcessingTimeInfo;
  last_verified: string;
  verification_status: VerificationStatus;
  verification_note_bn?: string;
  verification_note_en?: string;
  related_service_ids: string[];
  popular: boolean;
  updated_at: string;
}

export interface FollowUpOption {
  value: string;
  label_bn: string;
  label_en: string;
}

export interface FollowUpQuestion {
  slot: string;
  question_bn: string;
  question_en: string;
  options: FollowUpOption[];
}

export type GuidanceIntent =
  | 'service_info'
  | 'eligibility'
  | 'procedure'
  | 'documents'
  | 'fees_time'
  | 'clarification'
  | 'out_of_scope';

export interface MatchQuality {
  level: 'high' | 'moderate' | 'ambiguous' | 'insufficient';
  basis_bn: string;
  basis_en: string;
  margin?: number;
  signals: string[];
}

export interface AmbiguousCandidate {
  id: string;
  name_bn: string;
  name_en: string;
  reason_bn: string;
  reason_en: string;
}

export interface EvidenceUsed {
  service_id: string;
  rule_codes: string[];
  document_ids: string[];
  step_numbers: number[];
  source_ids: string[];
}

export interface FreshnessAssessment {
  status: 'fresh' | 'aging' | 'stale' | 'unknown';
  last_verified: string | null;
  age_days: number | null;
  source_conflicts: boolean;
  notes_bn: string[];
  notes_en: string[];
}

export interface MissingInformationItem {
  field:
    | 'fees'
    | 'processing_time'
    | 'eligibility_rules'
    | 'documents'
    | 'steps'
    | 'office'
    | 'sources'
    | 'service_coverage';
  message_bn: string;
  message_en: string;
}

export interface ReasoningTraceItem {
  type: 'intent' | 'ontology' | 'rule' | 'default_reasoning' | 'grounding' | 'clarification' | 'freshness';
  label_bn: string;
  label_en: string;
  detail_bn: string;
  detail_en: string;
}

export interface StructuredAssistantResponse {
  status: 'needs_followup' | 'needs_clarification' | 'resolved' | 'unverified';
  detected_service_id: string | null;
  detected_service_name_bn: string | null;
  detected_service_name_en: string | null;
  summary: string;
  guidance_intent?: GuidanceIntent;
  match_quality?: MatchQuality;
  ambiguous_candidates?: AmbiguousCandidate[];
  follow_up_intro?: string;
  follow_up_questions: FollowUpQuestion[];
  eligibility_rules: string[];
  required_documents: Array<{
    id: string;
    name: string;
    notes?: string;
    mandatory: boolean;
  }>;
  application_steps: Array<{
    step_number: number;
    title: string;
    description: string;
    channel: ApplicationMethod;
  }>;
  fees_and_time: {
    fees_text: string;
    fees_status: VerificationStatus | 'unknown';
    processing_time_text: string;
    processing_time_status: VerificationStatus | 'unknown';
  };
  office_info: {
    name: string;
    jurisdiction: string;
    website_url: string;
    helpline?: string;
  } | null;
  official_links: Array<{
    label: string;
    url: string;
  }>;
  sources: Array<{
    title: string;
    authority: string;
    url: string;
    last_verified: string;
    status: VerificationStatus;
  }>;
  last_verified: string | null;
  verification_status: VerificationStatus | 'unverified';
  next_action: string;
  related_services: Array<{
    id: string;
    name_bn: string;
    name_en: string;
  }>;
  reasoning_trace: ReasoningTraceItem[];
  caveat?: string;
  evidence_used?: EvidenceUsed;
  freshness?: FreshnessAssessment;
  missing_information?: MissingInformationItem[];
  generated_with: 'gemini_rag' | 'rule_engine';
}

export interface ChatSession {
  id: string;
  title: string;
  ownerId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  structured?: StructuredAssistantResponse;
  slotContext?: Record<string, string>;
}

export interface CategoryMeta {
  id: ServiceCategory;
  name_bn: string;
  name_en: string;
  description_bn: string;
  description_en: string;
}

export const SERVICE_CATEGORIES: CategoryMeta[] = [
  {
    id: 'birth_civil',
    name_bn: 'জন্ম ও নাগরিক নিবন্ধন',
    name_en: 'Birth & Civil Registration',
    description_bn: 'জন্ম ও মৃত্যু নিবন্ধন, সংশোধন ও সনদ যাচাই।',
    description_en: 'Birth & death registration, corrections, and verification.',
  },
  {
    id: 'identity',
    name_bn: 'পরিচয়পত্র সেবা',
    name_en: 'Identity Services',
    description_bn: 'জাতীয় পরিচয়পত্র (NID) সংশোধন ও রি-ইস্যু।',
    description_en: 'National ID (NID) correction and reissue services.',
  },
  {
    id: 'passport_immigration',
    name_bn: 'পাসপোর্ট ও ইমিগ্রেশন',
    name_en: 'Passport & Immigration',
    description_bn: 'নতুন ই-পাসপোর্ট আবেদন, নবায়ন ও ট্র্যাকিং।',
    description_en: 'New e-Passport application, renewal, and tracking.',
  },
  {
    id: 'police_security',
    name_bn: 'পুলিশ ও নিরাপত্তা',
    name_en: 'Police & Security',
    description_bn: 'পুলিশ ক্লিয়ারেন্স সার্টিফিকেট ও জিডি সেবা।',
    description_en: 'Police clearance certificates and GD services.',
  },
  {
    id: 'business',
    name_bn: 'ব্যবসা ও বাণিজ্য',
    name_en: 'Business Services',
    description_bn: 'ট্রেড লাইসেন্স আবেদন ও নবায়ন।',
    description_en: 'Trade license application and renewal.',
  },
  {
    id: 'land',
    name_bn: 'ভূমি সেবা',
    name_en: 'Land Services',
    description_bn: 'ই-নামজারি, খতিয়ান ও ভূমি উন্নয়ন কর।',
    description_en: 'e-Mutation, records (khatian), and land tax.',
  },
  {
    id: 'education',
    name_bn: 'শিক্ষা সেবা',
    name_en: 'Education Services',
    description_bn: 'বোর্ড সনদ সংশোধন ও যাচাইকরণ।',
    description_en: 'Education board certificate correction and verification.',
  },
  {
    id: 'social_welfare',
    name_bn: 'সামাজিক সুরক্ষা',
    name_en: 'Social Welfare',
    description_bn: 'ভাতা ও সামাজিক নিরাপত্তা কর্মসূচি।',
    description_en: 'Allowances and social protection programs.',
  },
];
