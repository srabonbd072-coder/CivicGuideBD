import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckSquare,
  ChevronDown,
  ExternalLink,
  MessageSquareText,
  Square,
} from 'lucide-react';
import { useKnowledgeBase } from '../contexts/KnowledgeBaseContext';
import { useLanguage } from '../contexts/LanguageContext';
import { SERVICE_CATEGORIES } from '../shared/types';
import { VerificationLabel } from '../components/VerificationNotice';
import { KnowledgeBaseErrorBanner } from '../components/KnowledgeBaseErrorBanner';
import { getSafeUrl, toBnDigits } from '../lib/utils';

export function ServiceDetailsPage() {
  const { id } = useParams<{ id: string }>();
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
    refresh,
  } = useKnowledgeBase();
  const [checkedDocs, setCheckedDocs] = useState<Record<string, boolean>>({});
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);

  const service = services.find((s) => s.id === id);

  const office = useMemo(
    () => (service ? offices.find((o) => o.id === service.office_id) : undefined),
    [service, offices]
  );

  const serviceDocs = useMemo(
    () => (service ? documents.filter((d) => service.required_document_ids.includes(d.id)) : []),
    [service, documents]
  );

  const serviceRules = useMemo(
    () =>
      service
        ? rules.filter((r) => r.service_id === service.id).sort((a, b) => b.priority - a.priority)
        : [],
    [service, rules]
  );

  const serviceSteps = useMemo(
    () =>
      service
        ? steps
            .filter((st) => st.service_id === service.id)
            .sort((a, b) => a.step_number - b.step_number)
        : [],
    [service, steps]
  );

  const serviceSources = useMemo(
    () => (service ? sources.filter((src) => service.source_ids.includes(src.id)) : []),
    [service, sources]
  );

  const serviceFaqs = useMemo(
    () => (service ? faqs.filter((f) => f.service_id === service.id) : []),
    [service, faqs]
  );

  const relatedServices = useMemo(
    () => (service ? services.filter((s) => service.related_service_ids.includes(s.id)) : []),
    [service, services]
  );

  if (!service) {
    if (isLoading && services.length === 0) {
      return (
        <div className="max-w-4xl mx-auto px-4 py-16 space-y-4">
          <div className="h-8 w-48 rounded-lg bg-slate-200 animate-pulse" />
          <div className="h-44 rounded-2xl bg-white border border-slate-200 animate-pulse" />
          <div className="h-64 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        </div>
      );
    }

    if (loadStatus === 'error') {
      return (
        <div className="max-w-3xl mx-auto px-4 py-16 space-y-6">
          <KnowledgeBaseErrorBanner
            errorKind={loadErrorKind}
            onRetry={() => void refresh()}
            isRetrying={isLoading}
          />
          <div className="text-center">
            <Link
              to="/services"
              className="inline-flex items-center gap-2 text-sm font-medium text-[#006A4E] hover:underline"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t('সেবা তালিকায় ফিরে যান', 'Back to directory')}</span>
            </Link>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-slate-900 mb-3">
          {t('সেবাটি খুঁজে পাওয়া যায়নি', 'Service not found')}
        </h1>
        <p className="text-slate-600 mb-6">
          {t(
            'অনুরোধকৃত সরকারি সেবার রেকর্ডটি জ্ঞানকোষে পাওয়া যায়নি।',
            'The requested government service record does not exist in our knowledge base.'
          )}
        </p>
        <Link
          to="/services"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#006A4E] text-white text-sm font-semibold hover:bg-[#00543E]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('সেবা তালিকায় ফিরে যান', 'Back to directory')}</span>
        </Link>
      </div>
    );
  }

  const categoryMeta = SERVICE_CATEGORIES.find((c) => c.id === service.category);
  const completedCount = serviceDocs.filter((d) => checkedDocs[d.id]).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <Link
        to="/services"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#006A4E] mb-6"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t('সকল সরকারি সেবা', 'All Services')}</span>
      </Link>

      {/* Outdated / Pending Warning */}
      {service.verification_status !== 'verified' && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-900">
            <p className="font-semibold mb-0.5">
              {service.verification_status === 'outdated'
                ? t('সতর্কতা: এই তথ্যটি হালনাগাদ প্রয়োজন', 'Warning: This information may be outdated')
                : t('তথ্যটি যাচাই প্রক্রিয়াধীন', 'Verification pending')}
            </p>
            <p className="text-amber-800">
              {lang === 'bn'
                ? service.verification_note_bn ||
                  'চূড়ান্ত আবেদন করার আগে সংশ্লিষ্ট সরকারি পোর্টাল থেকে সর্বশেষ নিয়ম ও ফি নিশ্চিত করুন।'
                : service.verification_note_en ||
                  'Confirm the latest rules and fees directly on the official portal before applying.'}
            </p>
          </div>
        </div>
      )}

      {/* Header Dossier Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 mb-8">
        <p className="text-xs text-slate-500 mb-2">
          {categoryMeta ? (lang === 'bn' ? categoryMeta.name_bn : categoryMeta.name_en) : service.category}
          <span className="mx-1.5" aria-hidden="true">·</span>
          {service.application_method === 'online'
            ? t('অনলাইন আবেদন', 'Online')
            : service.application_method === 'in_person'
              ? t('সরাসরি অফিস', 'In-person')
              : t('অনলাইন ও অফিস', 'Hybrid')}
        </p>

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div className="max-w-3xl">
            <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-3">
              {lang === 'bn' ? service.name_bn : service.name_en}
            </h1>
            <p className="text-slate-600 text-base leading-relaxed mb-4">
              {lang === 'bn' ? service.description_bn : service.description_en}
            </p>
            <VerificationLabel status={service.verification_status} date={service.last_verified} />
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col gap-3 shrink-0">
            <a
              href={getSafeUrl(service.official_url)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#006A4E] text-white text-sm font-semibold hover:bg-[#00543E] transition-colors whitespace-nowrap"
            >
              <span>{t('অফিসিয়াল পোর্টালে যান', 'Official Application Link')}</span>
              <ExternalLink className="w-4 h-4" />
            </a>
            <Link
              to={`/assistant?q=${encodeURIComponent(lang === 'bn' ? `${service.name_bn} সম্পর্কে বিস্তারিত জানতে চাই` : `Tell me about ${service.name_en}`)}&service=${service.id}`}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <MessageSquareText className="w-4 h-4 text-[#006A4E]" />
              <span>{t('AI সহায়কে জিজ্ঞাসা করুন', 'Ask AI Assistant')}</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-8 space-y-8">
          {/* Eligibility */}
          <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
            <h2 className="text-xl font-bold text-slate-900 mb-4">
              {t('যোগ্যতা ও প্রযোজ্য নিয়মসমূহ', 'Eligibility & Applicable Rules')}
            </h2>
            <ul className="space-y-2.5 text-sm text-slate-700 list-disc pl-5 mb-6">
              {(lang === 'bn' ? service.eligibility_summary_bn : service.eligibility_summary_en).map(
                (item, idx) => (
                  <li key={idx}>{item}</li>
                )
              )}
            </ul>

            {serviceRules.length > 0 && (
              <div className="pt-5 border-t border-slate-100 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('জ্ঞানকোষে সংরক্ষিত IF-THEN নিয়মসমূহ', 'Structured IF-THEN Rules')}
                </h3>
                {serviceRules.map((rule) => (
                  <div key={rule.id} className="rounded-xl bg-slate-50 border border-slate-200/80 p-4">
                    <p className="font-mono text-xs text-[#006A4E] mb-1">{rule.code}</p>
                    <p className="text-sm font-semibold text-slate-900 mb-1">
                      {lang === 'bn' ? rule.title_bn : rule.title_en}
                    </p>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {lang === 'bn' ? rule.outcome_bn : rule.outcome_en}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Interactive Required Documents Checklist */}
          <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-xl font-bold text-slate-900">
                {t('প্রয়োজনীয় কাগজপত্রের চেকলিস্ট', 'Required Documents Checklist')}
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {lang === 'bn'
                  ? `প্রস্তুত: ${toBnDigits(completedCount)} / ${toBnDigits(serviceDocs.length)}`
                  : `Ready: ${completedCount} / ${serviceDocs.length}`}
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              {serviceDocs.map((docItem) => {
                const checked = !!checkedDocs[docItem.id];
                return (
                  <button
                    key={docItem.id}
                    type="button"
                    onClick={() =>
                      setCheckedDocs((prev) => ({ ...prev, [docItem.id]: !prev[docItem.id] }))
                    }
                    className="w-full text-left py-4 flex items-start gap-3 hover:bg-slate-50/60 transition-colors rounded-lg px-2 -mx-2"
                  >
                    {checked ? (
                      <CheckSquare className="w-5 h-5 text-[#006A4E] shrink-0 mt-0.5" />
                    ) : (
                      <Square className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 min-w-0">
                      <p
                        className={`text-sm font-semibold ${
                          checked ? 'text-slate-500 line-through' : 'text-slate-900'
                        }`}
                      >
                        {lang === 'bn' ? docItem.name_bn : docItem.name_en}
                        <span className="ml-2 text-xs font-normal text-slate-500 no-underline inline-block">
                          · {docItem.mandatory ? t('বাধ্যতামূলক', 'Mandatory') : t('প্রযোজ্য ক্ষেত্রে', 'Conditional')}
                        </span>
                      </p>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        {lang === 'bn' ? docItem.description_bn : docItem.description_en}
                      </p>
                      {(docItem.notes_bn || docItem.notes_en) && (
                        <p className="text-xs text-amber-800 mt-1">
                          {lang === 'bn' ? docItem.notes_bn : docItem.notes_en}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Application Steps */}
          <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
            <h2 className="text-xl font-bold text-slate-900 mb-6">
              {t('ধাপে ধাপে আবেদন প্রক্রিয়া', 'Step-by-Step Application Process')}
            </h2>

            <div className="space-y-6">
              {serviceSteps.map((step) => (
                <div key={step.id} className="flex gap-4">
                  <div className="w-8 h-8 rounded-full bg-[#006A4E]/10 text-[#006A4E] font-mono text-sm font-semibold flex items-center justify-center shrink-0 tabular-nums">
                    {lang === 'bn' ? toBnDigits(step.step_number) : step.step_number}
                  </div>
                  <div className="flex-1 pb-5 border-b border-slate-100 last:border-b-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <h3 className="text-base font-semibold text-slate-900">
                        {lang === 'bn' ? step.title_bn : step.title_en}
                      </h3>
                      <span className="text-xs text-slate-500">
                        ·{' '}
                        {step.channel === 'online'
                          ? t('অনলাইন', 'Online')
                          : step.channel === 'in_person'
                            ? t('সরাসরি অফিস', 'In-person')
                            : t('অনলাইন ও অফিস', 'Hybrid')}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {lang === 'bn' ? step.description_bn : step.description_en}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Service FAQs */}
          {serviceFaqs.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
              <h2 className="text-xl font-bold text-slate-900 mb-4">
                {t('সম্পর্কিত সাধারণ জিজ্ঞাসা', 'Service FAQs')}
              </h2>
              <div className="divide-y divide-slate-100">
                {serviceFaqs.map((faq) => {
                  const isOpen = openFaqId === faq.id;
                  return (
                    <div key={faq.id}>
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                        className="w-full text-left py-4 flex items-center justify-between gap-4"
                      >
                        <span className="text-sm font-semibold text-slate-900">
                          {lang === 'bn' ? faq.question_bn : faq.question_en}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="pb-4 text-sm text-slate-600 leading-relaxed">
                          {lang === 'bn' ? faq.answer_bn : faq.answer_en}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Right Rail: Fees, Time, Office, Sources, Related */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <h3 className="text-base font-bold text-slate-900 mb-3">
              {t('আবেদন ফি ও সময়সীমা', 'Fees & Processing Time')}
            </h3>
            <div className="space-y-4 text-sm">
              <div>
                <p className="text-xs font-semibold text-slate-500 mb-1">
                  {t('প্রযোজ্য ফি', 'Applicable Fees')}
                </p>
                <p className="text-slate-700 leading-relaxed mb-1.5">
                  {lang === 'bn' ? service.fees.summary_bn : service.fees.summary_en}
                </p>
                <VerificationLabel status={service.fees.status} />
              </div>

              <div className="pt-4 border-t border-slate-100">
                <p className="text-xs font-semibold text-slate-500 mb-1">
                  {t('আনুমানিক সময়সীমা', 'Estimated Processing Time')}
                </p>
                <p className="text-slate-700 leading-relaxed mb-1.5">
                  {lang === 'bn'
                    ? service.processing_time.summary_bn
                    : service.processing_time.summary_en}
                </p>
                <VerificationLabel status={service.processing_time.status} />
              </div>
            </div>
          </div>

          {office && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6">
              <div className="flex items-center gap-2 mb-3">
                <Building2 className="w-4 h-4 text-[#006A4E]" />
                <h3 className="text-base font-bold text-slate-900">
                  {t('দায়িত্বপ্রাপ্ত অফিস', 'Responsible Office')}
                </h3>
              </div>
              <p className="text-sm font-semibold text-slate-900 mb-1">
                {lang === 'bn' ? office.name_bn : office.name_en}
              </p>
              <p className="text-sm text-slate-600 leading-relaxed mb-3">
                {lang === 'bn' ? office.jurisdiction_bn : office.jurisdiction_en}
              </p>
              {office.helpline && (
                <p className="text-xs font-semibold text-slate-800 mb-2 tabular-nums">
                  {t('সরকারি হেল্পলাইন:', 'Official Helpline:')} {office.helpline}
                </p>
              )}
              <a
                href={getSafeUrl(office.website_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#006A4E] hover:underline"
              >
                <span>{t('ওয়েবসাইট ভিজিট করুন', 'Visit office portal')}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <h3 className="text-base font-bold text-slate-900 mb-3">
              {t('অফিসিয়াল তথ্যসূত্র', 'Source Citations')}
            </h3>
            <div className="space-y-4">
              {serviceSources.map((src) => (
                <div key={src.id} className="pb-3 border-b border-slate-100 last:border-b-0 last:pb-0">
                  <a
                    href={getSafeUrl(src.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-semibold text-[#006A4E] hover:underline inline-flex items-center gap-1"
                  >
                    <span>{lang === 'bn' ? src.title_bn : src.title_en}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {lang === 'bn' ? src.authority_bn : src.authority_en}
                  </p>
                  <div className="mt-1">
                    <VerificationLabel status={src.status} date={src.last_verified} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {relatedServices.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6">
              <h3 className="text-base font-bold text-slate-900 mb-3">
                {t('সম্পর্কিত সেবাসমূহ', 'Related Services')}
              </h3>
              <div className="space-y-2">
                {relatedServices.map((rel) => (
                  <Link
                    key={rel.id}
                    to={`/services/${rel.id}`}
                    className="flex items-center justify-between gap-2 py-2 text-sm text-slate-800 hover:text-[#006A4E] transition-colors"
                  >
                    <span>{lang === 'bn' ? rel.name_bn : rel.name_en}</span>
                    <ArrowRight className="w-4 h-4 shrink-0 text-slate-400" />
                  </Link>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
