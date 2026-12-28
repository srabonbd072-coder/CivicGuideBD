import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  ChevronDown,
  FileCheck2,
  GitBranch,
  MessageSquareText,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useKnowledgeBase } from '../contexts/KnowledgeBaseContext';
import { useLanguage } from '../contexts/LanguageContext';
import { toBnDigits } from '../lib/utils';
import { SERVICE_CATEGORIES } from '../shared/types';
import { VerificationLabel } from '../components/VerificationNotice';
import { KnowledgeBaseErrorBanner } from '../components/KnowledgeBaseErrorBanner';

const HERO_IMG = '/src/assets/images/hero_dhaka_parliament_1797961320970.jpg';
const DOCS_IMG = '/src/assets/images/bangladesh_civic_documents_1798293018975.jpg';
const HALL_IMG = '/src/assets/images/bangladesh_service_hall_1798293018979.jpg';

export function LandingPage() {
  const { lang, t } = useLanguage();
  const { services, sources, rules, documents, faqs, isLoading, loadStatus, loadErrorKind, refresh } =
    useKnowledgeBase();
  const navigate = useNavigate();
  const [openFaqId, setOpenFaqId] = useState<string | null>('faq-platform-1');

  const popularServices = services.filter((s) => s.popular).slice(0, 6);
  const platformFaqs = faqs.filter((f) => f.service_id === 'platform' || f.id === 'faq-br-1' || f.id === 'faq-nid-1');
  const verifiedCount = services.filter((s) => s.verification_status === 'verified').length;

  const getCategoryLabel = (catId: string) => {
    const found = SERVICE_CATEGORIES.find((c) => c.id === catId);
    return found ? (lang === 'bn' ? found.name_bn : found.name_en) : catId;
  };

  const handlePreviewLaunch = (promptText: string) => {
    navigate(`/assistant?q=${encodeURIComponent(promptText)}`);
  };

  return (
    <div className="bg-[#F8FAFC]">
      {/* Hero Split Section */}
      <section className="bg-white border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6 flex flex-col justify-center"
            >
              <p className="text-xs font-semibold text-[#006A4E] tracking-wide mb-4">
                {t('বাংলাদেশের যাচাইকৃত নাগরিক সহায়তা জ্ঞানকোষ', 'Verified Civic Service Knowledge Base for Bangladesh')}
              </p>

              <h1 className="text-4xl sm:text-5xl font-bold text-slate-900 leading-[1.18] tracking-tight mb-5">
                {t('সরকারি সেবা এখন আপনার হাতেই', 'Government services, clearly explained')}
              </h1>

              <p className="text-base sm:text-lg text-slate-600 max-w-xl leading-relaxed mb-8">
                {t(
                  'বাংলায় জানুন সরকারি সেবার নিয়ম, প্রয়োজনীয় কাগজপত্র ও আবেদন প্রক্রিয়া। অনুমান নয়—প্রতিটি উত্তর আসে যাচাইকৃত সরকারি উৎস ও সুনির্দিষ্ট নিয়ম থেকে।',
                  'Understand official rules, required documents, and application steps in plain Bangla or English—grounded strictly in verified government portals.'
                )}
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <Link
                  to="/services"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#006A4E] text-white text-sm font-semibold hover:bg-[#00543E] transition-colors whitespace-nowrap shrink-0"
                >
                  <Search className="w-4 h-4" />
                  <span>{t('সেবা খুঁজুন', 'Find Services')}</span>
                </Link>
                <Link
                  to="/assistant"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageSquareText className="w-4 h-4 text-[#006A4E]" />
                  <span>{t('AI Assistant ব্যবহার করুন', 'Use AI Assistant')}</span>
                </Link>
              </div>
            </motion.div>

            {/* Right Column Editorial Image */}
            <motion.div
              initial={{ opacity: 0, scale: 0.985 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6"
            >
              <div className="w-full h-72 sm:h-96 lg:h-full min-h-[340px] rounded-2xl overflow-hidden bg-gradient-to-br from-[#006A4E]/15 via-slate-100 to-slate-200 border border-slate-200/80">
                <img
                  src={HERO_IMG}
                  alt={t('ঢাকার আধুনিক সরকারি স্থাপত্য', 'Modern civic architecture of Bangladesh')}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center"
                />
              </div>
            </motion.div>
          </div>

          {/* Full-width real statistics strip directly below hero */}
          <div className="mt-12 pt-8 border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="text-3xl font-bold text-slate-900 tabular-nums">
                {lang === 'bn' ? toBnDigits(services.length) : services.length}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                {t('তালিকাভুক্ত সরকারি সেবা', 'Indexed Government Services')}
                {' · '}
                {lang === 'bn' ? toBnDigits(verifiedCount) : verifiedCount} {t('টি যাচাইকৃত', 'verified')}
              </p>
            </div>
            <div>
              <p className="text-3xl font-bold text-slate-900 tabular-nums">
                {lang === 'bn' ? toBnDigits(sources.length) : sources.length}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                {t('অফিসিয়াল .gov.bd উৎস', 'Official .gov.bd Sources')}
              </p>
            </div>
            <div>
              <p className="text-3xl font-bold text-slate-900 tabular-nums">
                {lang === 'bn' ? toBnDigits(rules.length) : rules.length}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                {t('কাঠামোবদ্ধ IF-THEN নিয়ম', 'Structured IF-THEN Rules')}
              </p>
            </div>
            <div>
              <p className="text-3xl font-bold text-slate-900 tabular-nums">
                {lang === 'bn' ? toBnDigits(documents.length) : documents.length}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                {t('নথি ও কাগজপত্রের রেকর্ড', 'Catalogued Required Documents')}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive AI Assistant Preview */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5">
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-3">
              {t('তথ্য অসম্পূর্ণ হলে আগে প্রশ্ন করে নিশ্চিত হয়', 'Clarifies before asserting rules')}
            </h2>
            <p className="text-slate-600 leading-relaxed mb-6">
              {t(
                'সাধারণ চ্যাটবটের মতো অনুমান করে উত্তর না দিয়ে, CivicGuide BD ডিফল্ট রিজনিং ব্যবহার করে। প্রয়োজনীয় তথ্য জানা না থাকলে আগে সংক্ষিপ্ত প্রশ্ন করে সঠিক নিয়ম ও কাগজপত্রের তালিকা দেখায়।',
                'Instead of guessing like a generic chatbot, CivicGuide BD applies default reasoning—asking concise clarifying questions before matching explicit eligibility rules.'
              )}
            </p>
            <div className="space-y-2">
              {[
                {
                  bn: 'আমি আমার জন্ম নিবন্ধনে নাম সংশোধন করতে চাই।',
                  en: 'I want to correct my name on my birth registration.',
                },
                {
                  bn: 'NID সংশোধনের জন্য কী কী কাগজ লাগে?',
                  en: 'What documents are needed for NID correction?',
                },
                {
                  bn: 'নতুন পাসপোর্ট করতে কী করতে হবে?',
                  en: 'How do I apply for a new e-Passport?',
                },
              ].map((item) => {
                const text = lang === 'bn' ? item.bn : item.en;
                return (
                  <button
                    key={item.en}
                    type="button"
                    onClick={() => handlePreviewLaunch(text)}
                    className="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-[#006A4E]/50 hover:bg-[#006A4E]/[0.02] transition-colors flex items-center justify-between gap-3 group"
                  >
                    <span className="text-sm font-medium text-slate-800">{text}</span>
                    <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#006A4E] shrink-0 transition-colors" />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm">
              <div className="space-y-5">
                <div className="flex justify-end">
                  <div className="max-w-md px-4 py-3 rounded-2xl rounded-tr-sm bg-[#006A4E] text-white text-sm leading-relaxed">
                    {t(
                      'আমি আমার জন্ম নিবন্ধনে নাম সংশোধন করতে চাই।',
                      'I want to correct my name on my birth registration.'
                    )}
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="bg-slate-50 rounded-2xl rounded-tl-sm p-5 border border-slate-100">
                    <p className="text-sm font-semibold text-slate-900 mb-2">
                      {t(
                        'আপনি জন্ম নিবন্ধনের নাম সংশোধন করতে চান। সঠিক নিয়ম নির্ধারণ করতে কিছু তথ্য প্রয়োজন।',
                        'You want to correct a birth registration record. A few details are needed to apply the exact rule.'
                      )}
                    </p>
                    <ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5">
                      <li>{t('এটি কি আপনার নিজের জন্ম নিবন্ধন?', 'Is this your own birth registration?')}</li>
                      <li>{t('কোন তথ্যটি সংশোধন করতে চান?', 'Which field needs correction?')}</li>
                      <li>{t('নিবন্ধনটি কি অনলাইনে (১৭ ডিজিট) আছে?', 'Is the record digitized online (17 digits)?')}</li>
                    </ul>
                    <div className="mt-4 pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>{t('উৎস: bdris.gov.bd', 'Source: bdris.gov.bd')}</span>
                      <button
                        type="button"
                        onClick={() =>
                          handlePreviewLaunch(
                            t(
                              'আমি আমার জন্ম নিবন্ধনে নাম সংশোধন করতে চাই।',
                              'I want to correct my name on my birth registration.'
                            )
                          )
                        }
                        className="font-semibold text-[#006A4E] hover:underline whitespace-nowrap shrink-0"
                      >
                        {t('এই ডেমো চালিয়ে দেখুন →', 'Try this demo →')}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Popular Government Services */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">
              {t('জনপ্রিয় সরকারি সেবাসমূহ', 'Popular Government Services')}
            </h2>
            <p className="text-slate-600 mt-1 text-sm">
              {t(
                'যাচাইকৃত উৎসসহ বহুল ব্যবহৃত ৬টি নাগরিক সেবা।',
                'Six frequently requested civic procedures with cited sources.'
              )}
            </p>
          </div>
          <Link
            to="/services"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#006A4E] hover:underline whitespace-nowrap shrink-0"
          >
            <span>{t('সব সেবা দেখুন', 'View all services')}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {loadStatus === 'error' ? (
          <KnowledgeBaseErrorBanner
            errorKind={loadErrorKind}
            onRetry={() => void refresh()}
            isRetrying={isLoading}
            compact
          />
        ) : loadStatus === 'empty' && services.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-600">
            {t(
              'এই মুহূর্তে জ্ঞানকোষে কোনো প্রকাশিত সেবা পাওয়া যায়নি।',
              'No published services are currently available in the Knowledge Base.'
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {popularServices.map((svc) => (
            <Link
              key={svc.id}
              to={`/services/${svc.id}`}
              className="group bg-white rounded-2xl border border-slate-200 p-6 hover:border-[#006A4E]/50 hover:shadow-sm transition-all flex flex-col"
            >
              <p className="text-xs text-slate-500 mb-2">
                {getCategoryLabel(svc.category)}
                <span className="mx-1.5" aria-hidden="true">·</span>
                {svc.application_method === 'online'
                  ? t('অনলাইন', 'Online')
                  : svc.application_method === 'in_person'
                    ? t('সরাসরি অফিস', 'In-person')
                    : t('অনলাইন ও অফিস', 'Hybrid')}
              </p>
              <h3 className="text-lg font-semibold text-slate-900 group-hover:text-[#006A4E] transition-colors mb-2">
                {lang === 'bn' ? svc.short_title_bn : svc.short_title_en}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed mb-5 line-clamp-2 flex-1">
                {lang === 'bn' ? svc.description_bn : svc.description_en}
              </p>
              <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2">
                <VerificationLabel status={svc.verification_status} date={svc.last_verified} />
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#006A4E] transition-colors shrink-0" />
              </div>
            </Link>
            ))}
          </div>
        )}
      </section>

      {/* How CivicGuide BD Works + Editorial Image */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
          <div className="lg:col-span-5">
            <div className="w-full h-72 lg:h-full min-h-[300px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
              <img
                src={DOCS_IMG}
                alt={t('বাংলাদেশের সরকারি নথিপত্র, ফরম ও যাচাইকৃত ফাইল', 'Bangladesh official civic documents, dossier, and verification desk')}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col justify-center">
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-3">
              {t('CivicGuide BD কীভাবে কাজ করে', 'How CivicGuide BD works')}
            </h2>
            <p className="text-slate-600 mb-8">
              {t(
                'এটি শুধুই জেনারেটিভ AI নয়; প্রতিটি উত্তরের পেছনে রয়েছে চার স্তরের যাচাইযোগ্য যুক্তিবিন্যাস।',
                'Not a generic chat wrapper—every response passes through four inspectable reasoning layers.'
              )}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {[
                {
                  num: '01',
                  title: t('জ্ঞান উপস্থাপন', 'Knowledge Representation'),
                  desc: t(
                    'সেবা, কাগজপত্র, অফিস ও নিয়মসমূহকে কাঠামোবদ্ধ ডেটা হিসেবে সংরক্ষণ।',
                    'Services, documents, offices, and eligibility conditions modeled as structured entities.'
                  ),
                },
                {
                  num: '02',
                  title: t('অনটোলজি ও সম্পর্ক', 'Ontology Mapping'),
                  desc: t(
                    'কোন সেবার জন্য কোন নথি, কোন অফিস ও কোন সরকারি উৎস প্রযোজ্য তা গ্রাফে সংযুক্ত।',
                    'Explicit graph links connect each service to offices, rules, steps, and .gov.bd sources.'
                  ),
                },
                {
                  num: '03',
                  title: t('নিয়মভিত্তিক যুক্তি', 'Rule-Based Inference'),
                  desc: t(
                    'ব্যবহারকারীর তথ্যের ওপর IF-THEN নিয়ম প্রয়োগ করে প্রযোজ্য নির্দেশনা নির্ধারণ।',
                    'Evaluates deterministic IF-THEN rules against applicant facts with a full trace.'
                  ),
                },
                {
                  num: '04',
                  title: t('উৎসভিত্তিক AI সহায়তা', 'Source-Grounded RAG'),
                  desc: t(
                    'অজানা তথ্য বানিয়ে না বলে কেবল যাচাইকৃত উৎস থেকে সহজ বাংলায় সারাংশ তৈরি।',
                    'Synthesizes plain-language summaries exclusively from verified retrieved records.'
                  ),
                },
              ].map((step) => (
                <div key={step.num} className="pb-5 border-b border-slate-200">
                  <p className="font-mono text-xs text-[#006A4E] font-medium mb-1.5 tabular-nums">
                    {step.num}
                  </p>
                  <h3 className="text-base font-semibold text-slate-900 mb-1">{step.title}</h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{step.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Trust & Transparency */}
      <section className="bg-white border-y border-slate-200/80 py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-4">
                {t('স্বচ্ছতা ও যাচাইযোগ্য তথ্যের নিশ্চয়তা', 'Built for trust and verifiability')}
              </h2>
              <p className="text-slate-600 leading-relaxed mb-8">
                {t(
                  'সরকারি নিয়ম, ফি বা সময়সীমা নিয়ে ভুল তথ্য নাগরিকদের ভোগান্তির কারণ হয়। তাই CivicGuide BD প্রতিটি দাবির সাথে মূল সরকারি লিংক ও সর্বশেষ যাচাইকৃত তারিখ যুক্ত রাখে।',
                  'Inaccurate government fees or rules cause real friction. CivicGuide BD pairs every claim with its official portal link and verification date.'
                )}
              </p>

              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-[#006A4E] mt-0.5 shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {t('কোনো বানানো ফি বা সময়সীমা নয়', 'Zero fabricated fees or timelines')}
                    </h3>
                    <p className="text-sm text-slate-600">
                      {t(
                        'স্থানীয় অফিসভেদে ভিন্ন বা অযাচাইকৃত তথ্য স্পষ্টভাবে "যাচাই সাপেক্ষ" হিসেবে চিহ্নিত থাকে।',
                        'Variable or unconfirmed charges are clearly labeled pending verification.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <FileCheck2 className="w-5 h-5 text-[#006A4E] mt-0.5 shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {t('সরাসরি .gov.bd উৎসের সংযোগ', 'Direct official source citations')}
                    </h3>
                    <p className="text-sm text-slate-600">
                      {t(
                        'প্রতিটি সেবার বিবরণ ও AI উত্তরে ক্লিকযোগ্য অফিসিয়াল ওয়েবসাইটের লিংক যুক্ত থাকে।',
                        'Every service dossier and AI answer links directly to official Bangladesh portals.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <GitBranch className="w-5 h-5 text-[#006A4E] mt-0.5 shrink-0" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {t('ইন্টারঅ্যাক্টিভ জ্ঞান গ্রাফ', 'Inspectable ontology graph')}
                    </h3>
                    <p className="text-sm text-slate-600">
                      {t(
                        'কোন নিয়ম ও নথির ভিত্তিতে উত্তর তৈরি হয়েছে তা জ্ঞানকোষ পাতায় সরাসরি দেখা যায়।',
                        'Explore exactly how rules, offices, and documents connect in the Knowledge Base Explorer.'
                      )}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-8">
                <Link
                  to="/knowledge-base"
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#006A4E] hover:underline"
                >
                  <span>{t('জ্ঞানকোষ ও অনটোলজি গ্রাফ দেখুন', 'Explore the Ontology Graph')}</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="w-full h-72 lg:h-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
                <img
                  src={HALL_IMG}
                  alt={t('বাংলাদেশের আধুনিক নাগরিক সেবা কেন্দ্রের অভ্যন্তর', 'Interior of a modern citizen service center in Bangladesh')}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="text-center mb-10">
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">
            {t('সাধারণ জিজ্ঞাসা', 'Frequently Asked Questions')}
          </h2>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          {platformFaqs.map((faq) => {
            const isOpen = openFaqId === faq.id;
            return (
              <div key={faq.id}>
                <button
                  type="button"
                  onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                  className="w-full text-left px-6 py-5 flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <span className="text-base font-medium text-slate-900">
                    {lang === 'bn' ? faq.question_bn : faq.question_en}
                  </span>
                  <ChevronDown
                    className={`w-5 h-5 text-slate-500 shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-6 pb-5 text-sm text-slate-600 leading-relaxed">
                    {lang === 'bn' ? faq.answer_bn : faq.answer_en}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
