import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  GitBranch,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useKnowledgeBase } from '../contexts/KnowledgeBaseContext';
import { useLanguage } from '../contexts/LanguageContext';
import { KnowledgeBaseErrorBanner } from '../components/KnowledgeBaseErrorBanner';
import {
  getDocumentDependents,
  getOfficeDependents,
  getSourceDependents,
  validateAdminOfficialUrl,
} from '../shared/adminGovernance';
import {
  KNOWLEDGE_COLLECTION_ALLOWED_KEYS,
  validateApplicationStep,
  validateDocumentItem,
  validateEligibilityRule,
  validateGovernmentOffice,
  validateGovernmentService,
  validateOfficialSource,
  validateServiceFAQ,
  validateStrictWriteKeys,
  type KnowledgeCollectionName,
} from '../shared/knowledgeValidators';
import { cn, getSafeHostname, getSafeUrl, toBnDigits } from '../lib/utils';

type GovernanceTab = KnowledgeCollectionName | 'validator';

interface ValidationCheckReport {
  ok: boolean;
  collection: KnowledgeCollectionName;
  id: string | null;
  errors: string[];
  warnings: string[];
  formattedJson?: string;
}

const COLLECTION_FILE_PATH: Record<KnowledgeCollectionName, string> = {
  government_services: 'src/data/knowledge-base/government_services.json',
  documents: 'src/data/knowledge-base/documents.json',
  government_offices: 'src/data/knowledge-base/government_offices.json',
  official_sources: 'src/data/knowledge-base/official_sources.json',
  eligibility_rules: 'src/data/knowledge-base/eligibility_rules.json',
  application_steps: 'src/data/knowledge-base/application_steps.json',
  faqs: 'src/data/knowledge-base/faqs.json',
};

const DRAFT_TEMPLATES: Record<KnowledgeCollectionName, Record<string, unknown>> = {
  government_services: {
    id: 'example-service-id',
    name_bn: 'উদাহরণ সরকারি সেবা',
    name_en: 'Example Government Service',
    short_title_bn: 'উদাহরণ সেবা',
    short_title_en: 'Example Service',
    category: 'identity',
    description_bn: 'অফিসিয়াল পোর্টাল থেকে যাচাইকৃত সংক্ষিপ্ত বিবরণ।',
    description_en: 'Concise description verified from an official portal.',
    keywords: ['example'],
    application_method: 'online',
    office_id: 'office-nidw',
    official_url: 'https://services.nidw.gov.bd/nid-pub/',
    source_ids: ['src-nidw'],
    required_document_ids: ['doc-nid-copy'],
    eligibility_summary_bn: ['বাংলাদেশি নাগরিক হতে হবে।'],
    eligibility_summary_en: ['Must be a Bangladeshi citizen.'],
    fees: {
      status: 'pending',
      summary_bn: 'যাচাই সাপেক্ষ: অফিসিয়াল পোর্টালে সর্বশেষ ফি দেখুন।',
      summary_en: 'Pending verification: confirm the latest fee on the official portal.',
    },
    processing_time: {
      status: 'pending',
      summary_bn: 'যাচাই সাপেক্ষ: অফিসভেদে সময় ভিন্ন হতে পারে।',
      summary_en: 'Pending verification: processing duration varies by office.',
    },
    last_verified: '2026-12-01',
    verification_status: 'pending',
    related_service_ids: [],
    popular: false,
    updated_at: '2026-12-01',
  },
  documents: {
    id: 'doc-example',
    name_bn: 'উদাহরণ নথি',
    name_en: 'Example Supporting Document',
    description_bn: 'নথিটির প্রয়োজনীয় বিবরণ।',
    description_en: 'Purpose and acceptance criteria for the document.',
    mandatory: false,
  },
  government_offices: {
    id: 'office-example',
    name_bn: 'উদাহরণ সরকারি দপ্তর',
    name_en: 'Example Government Office',
    jurisdiction_bn: 'সংশ্লিষ্ট জেলা বা উপজেলা।',
    jurisdiction_en: 'Concerned district or upazila.',
    website_url: 'https://bangladesh.gov.bd/',
  },
  official_sources: {
    id: 'src-example',
    title_bn: 'উদাহরণ অফিসিয়াল পোর্টাল',
    title_en: 'Example Official Portal',
    authority_bn: 'সংশ্লিষ্ট সরকারি কর্তৃপক্ষ',
    authority_en: 'Concerned Government Authority',
    url: 'https://bangladesh.gov.bd/',
    last_verified: '2026-12-01',
    status: 'pending',
  },
  eligibility_rules: {
    id: 'rule-example',
    service_id: 'nid-correction',
    code: 'EX-R01',
    title_bn: 'উদাহরণ যোগ্যতা নিয়ম',
    title_en: 'Example Eligibility Rule',
    condition_expression: 'IF service == nid-correction',
    conditions: { service: 'nid-correction' },
    outcome_bn: 'যোগ্যতার শর্ত ও ফলাফল।',
    outcome_en: 'Eligibility requirement and outcome.',
    applies_to_bn: 'যোগ্য আবেদনকারী',
    applies_to_en: 'Eligible applicants',
    required_document_ids: ['doc-nid-copy'],
    recommended_next_action_bn: 'অফিসিয়াল পোর্টাল দেখুন।',
    recommended_next_action_en: 'Visit the official portal.',
    priority: 50,
    source_id: 'src-nidw',
  },
  application_steps: {
    id: 'step-example-1',
    service_id: 'nid-correction',
    step_number: 1,
    title_bn: 'প্রথম ধাপ',
    title_en: 'First Step',
    description_bn: 'অফিসিয়াল পোর্টালে প্রবেশ করে আবেদন শুরু করুন।',
    description_en: 'Open the official portal and begin the application.',
    channel: 'online',
    optional_url: 'https://services.nidw.gov.bd/nid-pub/',
  },
  faqs: {
    id: 'faq-example-1',
    service_id: 'platform',
    question_bn: 'উদাহরণ প্রশ্ন?',
    question_en: 'Example question?',
    answer_bn: 'যাচাইকৃত সংক্ষিপ্ত উত্তর।',
    answer_en: 'Verified concise answer.',
    source_id: 'src-bd-portal',
  },
};

function statusBadgeClass(status: string): string {
  if (status === 'verified') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (status === 'outdated') return 'bg-red-50 text-red-800 border-red-200';
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

function downloadJsonFile(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminDashboardPage() {
  const { lang, t } = useLanguage();
  const {
    services,
    documents,
    offices,
    sources,
    rules,
    steps,
    faqs,
    isLoading,
    loadStatus,
    loadErrorKind,
    dataSource,
    fetchedAt,
    skippedInvalidCount,
    warning,
    refresh,
  } = useKnowledgeBase();

  const [activeTab, setActiveTab] = useState<GovernanceTab>('government_services');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Client-side Draft JSON Validator (read-only governance helper — no runtime writes)
  const [validatorCollection, setValidatorCollection] =
    useState<KnowledgeCollectionName>('government_services');
  const [draftInput, setDraftInput] = useState<string>(() =>
    JSON.stringify(DRAFT_TEMPLATES.government_services, null, 2)
  );
  const [validationReport, setValidationReport] = useState<ValidationCheckReport | null>(null);

  const collectionMap = useMemo<Record<KnowledgeCollectionName, unknown[]>>(
    () => ({
      government_services: services,
      documents,
      government_offices: offices,
      official_sources: sources,
      eligibility_rules: rules,
      application_steps: steps,
      faqs,
    }),
    [services, documents, offices, sources, rules, steps, faqs]
  );

  const statusCounts = useMemo(() => {
    const verified = services.filter((s) => s.verification_status === 'verified').length;
    const pending = services.filter((s) => s.verification_status === 'pending').length;
    const outdated = services.filter((s) => s.verification_status === 'outdated').length;
    return { verified, pending, outdated };
  }, [services]);

  const totalRecords =
    services.length +
    documents.length +
    offices.length +
    sources.length +
    rules.length +
    steps.length +
    faqs.length;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const runDraftValidation = () => {
    const errors: string[] = [];
    const warnings: string[] = [];

    let parsed: unknown;
    try {
      parsed = JSON.parse(draftInput);
    } catch (err) {
      setValidationReport({
        ok: false,
        collection: validatorCollection,
        id: null,
        errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
        warnings: [],
      });
      return;
    }

    const keyCheck = validateStrictWriteKeys(validatorCollection, parsed);
    if (!keyCheck.ok) {
      errors.push(keyCheck.reason);
    }

    const rawId =
      parsed &&
      typeof parsed === 'object' &&
      'id' in parsed &&
      typeof (parsed as { id: unknown }).id === 'string'
        ? (parsed as { id: string }).id
        : null;

    let validatedValue: unknown = null;

    switch (validatorCollection) {
      case 'government_services': {
        const res = validateGovernmentService(parsed);
        if (!res.ok) errors.push(res.reason);
        else {
          validatedValue = res.value;
          const urlCheck = validateAdminOfficialUrl(res.value.official_url, {
            status: res.value.verification_status,
          });
          if (!urlCheck.ok) errors.push(urlCheck.reason_en || 'Invalid official_url.');
          if (!offices.some((o) => o.id === res.value.office_id)) {
            warnings.push(`Referenced office_id "${res.value.office_id}" is not in current offices.`);
          }
          for (const sid of res.value.source_ids) {
            if (!sources.some((s) => s.id === sid)) {
              warnings.push(`Referenced source_id "${sid}" is not in current official_sources.`);
            }
          }
          for (const did of res.value.required_document_ids) {
            if (!documents.some((d) => d.id === did)) {
              warnings.push(`Referenced document_id "${did}" is not in current documents.`);
            }
          }
        }
        break;
      }
      case 'documents': {
        const res = validateDocumentItem(parsed);
        if (!res.ok) errors.push(res.reason);
        else validatedValue = res.value;
        break;
      }
      case 'government_offices': {
        const res = validateGovernmentOffice(parsed);
        if (!res.ok) errors.push(res.reason);
        else {
          validatedValue = res.value;
          const urlCheck = validateAdminOfficialUrl(res.value.website_url);
          if (!urlCheck.ok) errors.push(urlCheck.reason_en || 'Invalid website_url.');
        }
        break;
      }
      case 'official_sources': {
        const res = validateOfficialSource(parsed);
        if (!res.ok) errors.push(res.reason);
        else {
          validatedValue = res.value;
          const urlCheck = validateAdminOfficialUrl(res.value.url, { status: res.value.status });
          if (!urlCheck.ok) errors.push(urlCheck.reason_en || 'Invalid source url.');
        }
        break;
      }
      case 'eligibility_rules': {
        const res = validateEligibilityRule(parsed);
        if (!res.ok) errors.push(res.reason);
        else {
          validatedValue = res.value;
          if (!services.some((s) => s.id === res.value.service_id)) {
            warnings.push(`Referenced service_id "${res.value.service_id}" is not in current services.`);
          }
          if (!sources.some((s) => s.id === res.value.source_id)) {
            warnings.push(`Referenced source_id "${res.value.source_id}" is not in current official_sources.`);
          }
        }
        break;
      }
      case 'application_steps': {
        const res = validateApplicationStep(parsed);
        if (!res.ok) errors.push(res.reason);
        else {
          validatedValue = res.value;
          if (res.value.optional_url) {
            const urlCheck = validateAdminOfficialUrl(res.value.optional_url);
            if (!urlCheck.ok) errors.push(urlCheck.reason_en || 'Invalid optional_url.');
          }
          if (!services.some((s) => s.id === res.value.service_id)) {
            warnings.push(`Referenced service_id "${res.value.service_id}" is not in current services.`);
          }
        }
        break;
      }
      case 'faqs': {
        const res = validateServiceFAQ(parsed);
        if (!res.ok) errors.push(res.reason);
        else {
          validatedValue = res.value;
          if (res.value.service_id !== 'platform' && !services.some((s) => s.id === res.value.service_id)) {
            warnings.push(`Referenced service_id "${res.value.service_id}" is not in current services.`);
          }
          if (res.value.source_id && !sources.some((s) => s.id === res.value.source_id)) {
            warnings.push(`Referenced source_id "${res.value.source_id}" is not in current official_sources.`);
          }
        }
        break;
      }
    }

    if (rawId) {
      const existing = collectionMap[validatorCollection] as Array<{ id?: string }>;
      if (existing.some((item) => item.id === rawId)) {
        warnings.push(
          `ID "${rawId}" already exists in ${validatorCollection}. Replace the existing object rather than appending a duplicate.`
        );
      }
    }

    setValidationReport({
      ok: errors.length === 0,
      collection: validatorCollection,
      id: rawId,
      errors,
      warnings,
      formattedJson: validatedValue ? JSON.stringify(validatedValue, null, 2) : undefined,
    });
  };

  const tabs: Array<{ id: GovernanceTab; label: string; count?: number }> = [
    { id: 'government_services', label: t('সেবাসমূহ', 'Services'), count: services.length },
    { id: 'documents', label: t('নথিপত্র', 'Documents'), count: documents.length },
    { id: 'government_offices', label: t('অফিস', 'Offices'), count: offices.length },
    { id: 'official_sources', label: t('উৎস', 'Sources'), count: sources.length },
    { id: 'eligibility_rules', label: t('নিয়ম', 'Rules'), count: rules.length },
    { id: 'application_steps', label: t('ধাপ', 'Steps'), count: steps.length },
    { id: 'faqs', label: t('প্রশ্নোত্তর', 'FAQs'), count: faqs.length },
    { id: 'validator', label: t('JSON যাচাইকারী', 'JSON Validator') },
  ];

  const activeCollection = activeTab !== 'validator' ? activeTab : null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[#006A4E] text-xs font-semibold mb-3">
            <GitBranch className="w-3.5 h-3.5" />
            <span>
              {t('রিপোজিটরি-ভিত্তিক জ্ঞানকোষ (শুধুমাত্র পাঠযোগ্য)', 'Repository-Managed KB (Read-Only Console)')}
            </span>
          </div>
          <h1 className="text-3xl font-bold text-slate-900">
            {t('জ্ঞানকোষ গভার্নেন্স ও যাচাইকরণ কনসোল', 'Knowledge Base Governance Console')}
          </h1>
          <p className="text-slate-600 text-sm sm:text-base mt-1.5 max-w-3xl">
            {t(
              'CivicGuide BD এখন সম্পূর্ণ Firebase-মুক্ত। সকল ৭টি সরকারি জ্ঞানকোষ সংগ্রহ সংস্করণ-নিয়ন্ত্রিত JSON ফাইলে সংরক্ষিত থাকে এবং Pull Request ও যাচাইকরণের মাধ্যমে হালনাগাদ করা হয়।',
              'CivicGuide BD operates without Firebase or runtime database writes. All 7 government Knowledge Base collections are version-controlled JSON files updated through Pull Request review and deployment.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refresh()}
          disabled={isLoading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={cn('w-4 h-4 text-[#006A4E]', isLoading && 'animate-spin')} />
          <span>{t('পুনরায় লোড করুন', 'Reload Snapshot')}</span>
        </button>
      </div>

      {/* Explicit Architecture & Security Notice */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row items-start gap-4">
        <ShieldCheck className="w-6 h-6 text-[#006A4E] shrink-0 mt-0.5" />
        <div className="space-y-1.5 text-sm text-slate-700">
          <p className="font-semibold text-slate-900">
            {t(
              'নিরাপত্তা ও পরিবর্তন প্রক্রিয়া (কোনো পাবলিক রাইট এন্ডপয়েন্ট নেই)',
              'Governance & Security Model (No Public Write Endpoints)'
            )}
          </p>
          <p className="leading-relaxed text-xs sm:text-sm text-slate-600">
            {t(
              'রানটাইমে CRUD, সিডিং, নাগরিক প্রশ্ন লগিং এবং ডাটাবেস অডিট লগ সম্পূর্ণ সরিয়ে ফেলা হয়েছে। যেকোনো তথ্য হালনাগাদের জন্য নিচের JSON Validator ব্যবহার করে রেকর্ড যাচাই করুন, সংশ্লিষ্ট src/data/knowledge-base/*.json ফাইল আপডেট করুন এবং Git Commit / PR-এর মাধ্যমে অডিট ট্রেইলসহ Vercel-এ ডিপ্লয় করুন।',
              'Runtime CRUD mutations, database seeding, citizen-question logging, and Firebase authentication have been removed. To update records, validate draft JSON below, edit the target file under src/data/knowledge-base/*.json, and deploy via Git commit/Pull Request so every change has a verifiable audit history.'
            )}
          </p>
        </div>
      </div>

      {/* Load Status Banner */}
      {loadStatus === 'error' ? (
        <KnowledgeBaseErrorBanner
          errorKind={loadErrorKind}
          onRetry={() => void refresh()}
          isRetrying={isLoading}
          compact
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#006A4E] shrink-0" />
            <span>
              <strong>{t('উৎস:', 'Source:')}</strong>{' '}
              <code className="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-slate-200">
                {dataSource ?? 'loading'}
              </code>
              {' · '}
              <span className="tabular-nums">
                {lang === 'bn'
                  ? `মোট ${toBnDigits(totalRecords)}টি যাচাইকৃত রেকর্ড`
                  : `${totalRecords} validated records`}
              </span>
              {skippedInvalidCount > 0 && (
                <span className="ml-2 text-amber-700 font-semibold">
                  ({skippedInvalidCount} skipped invalid)
                </span>
              )}
            </span>
          </div>
          {fetchedAt && (
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {t('স্ন্যাপশট:', 'Snapshot:')} {fetchedAt}
            </span>
          )}
        </div>
      )}

      {warning && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{warning}</span>
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">{t('মোট রেকর্ড (৭ সংগ্রহ)', 'Total Records (7 Collections)')}</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {lang === 'bn' ? toBnDigits(totalRecords) : totalRecords}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">{t('যাচাইকৃত সেবা', 'Verified Services')}</p>
          <p className="text-2xl font-bold text-[#006A4E] mt-1 tabular-nums">
            {lang === 'bn' ? toBnDigits(statusCounts.verified) : statusCounts.verified}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">{t('যাচাই সাপেক্ষ সেবা', 'Pending Services')}</p>
          <p className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">
            {lang === 'bn' ? toBnDigits(statusCounts.pending) : statusCounts.pending}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">{t('পুরোনো / বাতিলযোগ্য', 'Outdated Services')}</p>
          <p className="text-2xl font-bold text-[#F42A41] mt-1 tabular-nums">
            {lang === 'bn' ? toBnDigits(statusCounts.outdated) : statusCounts.outdated}
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5',
              activeTab === tab.id
                ? 'bg-[#006A4E] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            )}
          >
            {tab.id === 'validator' && <FileJson className="w-3.5 h-3.5" />}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={cn(
                  'tabular-nums text-[11px] px-1.5 py-0.5 rounded',
                  activeTab === tab.id ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                )}
              >
                {lang === 'bn' ? toBnDigits(tab.count) : tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Active Collection Export Header */}
      {activeCollection && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-600">
            {t('ফাইল পাথ:', 'Repository file:')}{' '}
            <code className="font-mono text-[11px] bg-slate-100 px-2 py-0.5 rounded text-slate-800">
              {COLLECTION_FILE_PATH[activeCollection]}
            </code>
          </p>
          <button
            type="button"
            onClick={() =>
              downloadJsonFile(`${activeCollection}.json`, collectionMap[activeCollection])
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5 text-[#006A4E]" />
            <span>{t('JSON ডাউনলোড করুন', 'Export Collection JSON')}</span>
          </button>
        </div>
      )}

      {/* Collection Views */}
      {activeTab === 'government_services' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {services.map((svc) => (
            <article key={svc.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900">
                    {lang === 'bn' ? svc.name_bn : svc.name_en}
                  </h2>
                  <p className="font-mono text-[11px] text-slate-500 mt-0.5">{svc.id}</p>
                </div>
                <span
                  className={cn(
                    'text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0',
                    statusBadgeClass(svc.verification_status)
                  )}
                >
                  {svc.verification_status}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 pt-1">
                <div>
                  <span className="text-slate-400 block">{t('ফি অবস্থা', 'Fee status')}</span>
                  <span className="font-medium text-slate-800">{svc.fees.status}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">{t('সময়সীমা অবস্থা', 'Time status')}</span>
                  <span className="font-medium text-slate-800">{svc.processing_time.status}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">{t('সর্বশেষ যাচাই', 'Last verified')}</span>
                  <span className="font-mono text-slate-800">{svc.last_verified}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">{t('অফিসিয়াল পোর্টাল', 'Official portal')}</span>
                  <a
                    href={getSafeUrl(svc.official_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#006A4E] hover:underline font-medium"
                  >
                    <span>{getSafeHostname(svc.official_url, 'portal')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  {svc.required_document_ids.length} docs · {svc.source_ids.length} sources
                </span>
                <button
                  type="button"
                  onClick={() => void copyText(svc.id, JSON.stringify(svc, null, 2))}
                  className="inline-flex items-center gap-1 text-[#006A4E] font-semibold hover:underline"
                >
                  {copiedId === svc.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === svc.id ? t('কপি হয়েছে', 'Copied') : t('JSON কপি', 'Copy JSON')}</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {activeTab === 'documents' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">ID</th>
                <th className="px-4 py-3 font-semibold">{t('নথির নাম', 'Document Name')}</th>
                <th className="px-4 py-3 font-semibold">{t('ধরন', 'Required')}</th>
                <th className="px-4 py-3 font-semibold">{t('ব্যবহারকারী রেকর্ড', 'Dependents')}</th>
                <th className="px-4 py-3 font-semibold text-right">JSON</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {documents.map((d) => {
                const deps = getDocumentDependents(d.id, services, rules);
                return (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{d.id}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {lang === 'bn' ? d.name_bn : d.name_en}
                    </td>
                    <td className="px-4 py-3">{d.mandatory ? t('বাধ্যতামূলক', 'Mandatory') : t('ঐচ্ছিক/শর্তাধীন', 'Conditional')}</td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">{deps.references.length}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void copyText(d.id, JSON.stringify(d, null, 2))}
                        className="text-[#006A4E] font-semibold hover:underline"
                      >
                        {copiedId === d.id ? t('কপি হয়েছে', 'Copied') : t('কপি', 'Copy')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'government_offices' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">ID</th>
                <th className="px-4 py-3 font-semibold">{t('অফিসের নাম', 'Office')}</th>
                <th className="px-4 py-3 font-semibold">{t('হেল্পলাইন', 'Helpline')}</th>
                <th className="px-4 py-3 font-semibold">{t('পোর্টাল', 'Portal')}</th>
                <th className="px-4 py-3 font-semibold">{t('সংশ্লিষ্ট সেবা', 'Services')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {offices.map((o) => {
                const deps = getOfficeDependents(o.id, services);
                return (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{o.id}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {lang === 'bn' ? o.name_bn : o.name_en}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700">{o.helpline || '—'}</td>
                    <td className="px-4 py-3">
                      <a
                        href={getSafeUrl(o.website_url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#006A4E] hover:underline inline-flex items-center gap-1"
                      >
                        {getSafeHostname(o.website_url, o.id)}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">{deps.references.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'official_sources' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">ID</th>
                <th className="px-4 py-3 font-semibold">{t('উৎসের নাম', 'Source')}</th>
                <th className="px-4 py-3 font-semibold">{t('অবস্থা', 'Status')}</th>
                <th className="px-4 py-3 font-semibold">{t('যাচাই তারিখ', 'Verified')}</th>
                <th className="px-4 py-3 font-semibold">{t('রেফারেন্স', 'Refs')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sources.map((s) => {
                const deps = getSourceDependents(s.id, services, rules, faqs);
                return (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{s.id}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">
                        {lang === 'bn' ? s.title_bn : s.title_en}
                      </div>
                      <a
                        href={getSafeUrl(s.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-[#006A4E] hover:underline inline-flex items-center gap-1 mt-0.5"
                      >
                        {s.url}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          'text-[11px] font-semibold px-2 py-0.5 rounded-full border',
                          statusBadgeClass(s.status)
                        )}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700">{s.last_verified}</td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">{deps.references.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'eligibility_rules' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Code</th>
                <th className="px-4 py-3 font-semibold">{t('সেবা', 'Service')}</th>
                <th className="px-4 py-3 font-semibold">{t('শিরোনাম ও শর্ত', 'Rule & Condition')}</th>
                <th className="px-4 py-3 font-semibold">{t('অগ্রাধিকার', 'Priority')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rules.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono font-semibold text-[#006A4E]">{r.code}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{r.service_id}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{lang === 'bn' ? r.title_bn : r.title_en}</div>
                    <code className="block text-[11px] text-slate-500 font-mono mt-0.5">{r.condition_expression}</code>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-slate-700">{r.priority}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'application_steps' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{t('সেবা', 'Service')}</th>
                <th className="px-4 py-3 font-semibold">#</th>
                <th className="px-4 py-3 font-semibold">{t('ধাপ', 'Step Title')}</th>
                <th className="px-4 py-3 font-semibold">{t('মাধ্যম', 'Channel')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {steps.map((st) => (
                <tr key={st.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{st.service_id}</td>
                  <td className="px-4 py-3 tabular-nums font-semibold text-slate-900">{st.step_number}</td>
                  <td className="px-4 py-3 font-medium text-slate-900">{lang === 'bn' ? st.title_bn : st.title_en}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{st.channel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'faqs' && (
        <div className="space-y-3">
          {faqs.map((f) => (
            <div key={f.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                <span>{f.id}</span>
                <span>service_id: {f.service_id}</span>
              </div>
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'bn' ? f.question_bn : f.question_en}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {lang === 'bn' ? f.answer_bn : f.answer_en}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Client-side PR Draft JSON Validator */}
      {activeTab === 'validator' && (
        <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {t('PR খসড়া JSON যাচাইকারী (কোনো লাইভ পরিবর্তন হয় না)', 'Repository Draft JSON Validator')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              {t(
                'নতুন বা হালনাগাদ রেকর্ড Git Pull Request-এ যোগ করার আগে স্কিমা, অনুমোদিত ফিল্ড এবং নিরাপদ .gov.bd লিংক যাচাই করুন।',
                'Validate candidate records against strict field allowlists, schema rules, .gov.bd URL safety, and referential integrity before opening a Pull Request.'
              )}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <label className="text-xs font-semibold text-slate-700" htmlFor="validator-collection">
              {t('সংগ্রহ নির্বাচন করুন:', 'Target collection:')}
            </label>
            <select
              id="validator-collection"
              value={validatorCollection}
              onChange={(e) => {
                const next = e.target.value as KnowledgeCollectionName;
                setValidatorCollection(next);
                setDraftInput(JSON.stringify(DRAFT_TEMPLATES[next], null, 2));
                setValidationReport(null);
              }}
              className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono bg-white"
            >
              {(Object.keys(COLLECTION_FILE_PATH) as KnowledgeCollectionName[]).map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
            <span className="text-[11px] font-mono text-slate-500">
              → {COLLECTION_FILE_PATH[validatorCollection]}
            </span>
          </div>

          <div className="text-[11px] text-slate-500">
            <strong>{t('অনুমোদিত ফিল্ড:', 'Allowed keys:')}</strong>{' '}
            <code className="font-mono">
              {Array.from(KNOWLEDGE_COLLECTION_ALLOWED_KEYS[validatorCollection]).join(', ')}
            </code>
          </div>

          <textarea
            value={draftInput}
            onChange={(e) => setDraftInput(e.target.value)}
            rows={14}
            spellCheck={false}
            aria-label="Draft JSON record"
            className="w-full rounded-xl border border-slate-300 bg-slate-50 p-4 font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#006A4E]"
          />

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={runDraftValidation}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#006A4E] text-white text-xs sm:text-sm font-semibold hover:bg-[#00543E]"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{t('খসড়া JSON যাচাই করুন', 'Validate Draft Record')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftInput(JSON.stringify(DRAFT_TEMPLATES[validatorCollection], null, 2));
                setValidationReport(null);
              }}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t('নমুনা রিসেট করুন', 'Reset Template')}
            </button>
          </div>

          {validationReport && (
            <div
              className={cn(
                'rounded-xl border p-4 space-y-3 text-xs',
                validationReport.ok
                  ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
                  : 'border-red-200 bg-red-50/70 text-red-950'
              )}
            >
              <div className="flex items-center justify-between gap-3">
                <p className="font-bold flex items-center gap-2">
                  {validationReport.ok ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#006A4E]" />
                      <span>
                        {t(
                          'স্কিমা ও লিংক যাচাই সফল! রেকর্ডটি PR-এর জন্য প্রস্তুত।',
                          'Validation passed! This record matches repository schema & URL safety rules.'
                        )}
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-4 h-4 text-[#F42A41]" />
                      <span>
                        {t(
                          'যাচাই ব্যর্থ হয়েছে — নিচের ত্রুটিগুলো সমাধান করুন।',
                          'Validation failed — fix the errors below before committing.'
                        )}
                      </span>
                    </>
                  )}
                </p>
                {validationReport.ok && validationReport.formattedJson && (
                  <button
                    type="button"
                    onClick={() => void copyText('validated-draft', validationReport.formattedJson!)}
                    className="inline-flex items-center gap-1 text-[#006A4E] font-semibold hover:underline"
                  >
                    {copiedId === 'validated-draft' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === 'validated-draft' ? t('কপি হয়েছে', 'Copied') : t('বিন্যস্ত JSON কপি', 'Copy Formatted JSON')}</span>
                  </button>
                )}
              </div>

              {validationReport.errors.length > 0 && (
                <ul className="list-disc pl-5 space-y-1 text-red-800">
                  {validationReport.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              )}

              {validationReport.warnings.length > 0 && (
                <div className="pt-2 border-t border-slate-200/70">
                  <p className="font-semibold text-amber-800 mb-1">
                    {t('সতর্কতা (রেফারেন্স/ডুপ্লিকেট):', 'Warnings (references / duplicates):')}
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-amber-900">
                    {validationReport.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
