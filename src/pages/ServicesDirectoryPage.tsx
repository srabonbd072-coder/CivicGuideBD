import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ExternalLink, Search, X } from 'lucide-react';
import { useKnowledgeBase } from '../contexts/KnowledgeBaseContext';
import { useLanguage } from '../contexts/LanguageContext';
import { SERVICE_CATEGORIES, type ServiceCategory } from '../shared/types';
import { VerificationLabel } from '../components/VerificationNotice';
import { KnowledgeBaseErrorBanner } from '../components/KnowledgeBaseErrorBanner';
import { cn, getSafeHostname, getSafeUrl, toBnDigits } from '../lib/utils';

export function ServicesDirectoryPage() {
  const { lang, t } = useLanguage();
  const { services, documents, sources, isLoading, loadStatus, loadErrorKind, refresh } = useKnowledgeBase();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | 'all'>('all');

  const docMap = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents]);
  const srcMap = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return services.filter((svc) => {
      const catMatch = selectedCategory === 'all' || svc.category === selectedCategory;
      if (!catMatch) return false;
      if (!q) return true;
      const haystack = [
        svc.name_bn,
        svc.name_en,
        svc.short_title_bn,
        svc.short_title_en,
        svc.description_bn,
        svc.description_en,
        ...svc.keywords,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [services, searchQuery, selectedCategory]);

  const getCategoryName = (catId: string) => {
    const cat = SERVICE_CATEGORIES.find((c) => c.id === catId);
    return cat ? (lang === 'bn' ? cat.name_bn : cat.name_en) : catId;
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-slate-900 mb-2">
          {t('সরকারি সেবা তালিকা', 'Government Services Directory')}
        </h1>
        <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
          {t(
            'সেবার নাম বা সাধারণ বাংলা ভাষায় খুঁজুন—যেমন "নাম সংশোধন", "NID", "পাসপোর্ট" অথবা "জমি"।',
            'Search by service name or natural language query such as "name correction", "NID", or "passport".'
          )}
        </p>
      </div>

      {/* Search bar */}
      <div className="mb-6 relative max-w-2xl">
        <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t(
            'সেবা খুঁজুন (উদা: জন্ম নিবন্ধন, পাসপোর্ট, পুলিশ ক্লিয়ারেন্স)...',
            'Search services (e.g., birth registration, passport, police clearance)...'
          )}
          className="w-full pl-12 pr-10 py-3.5 rounded-xl bg-white border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#006A4E]/30 focus:border-[#006A4E]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label={t('অনুসন্ধান মুছুন', 'Clear search')}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Category Filter Buttons */}
      <div className="flex flex-wrap gap-2 mb-8">
        <button
          type="button"
          onClick={() => setSelectedCategory('all')}
          className={cn(
            'px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
            selectedCategory === 'all'
              ? 'bg-[#006A4E] text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          )}
        >
          {t('সকল সেবা', 'All Services')}
        </button>
        {SERVICE_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setSelectedCategory(cat.id)}
            className={cn(
              'px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
              selectedCategory === cat.id
                ? 'bg-[#006A4E] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            )}
          >
            {lang === 'bn' ? cat.name_bn : cat.name_en}
          </button>
        ))}
      </div>

      {/* Results Header */}
      <div className="flex items-center justify-between mb-5 text-xs text-slate-500">
        <span className="tabular-nums">
          {lang === 'bn'
            ? `${toBnDigits(filteredServices.length)}টি সেবা পাওয়া গেছে`
            : `${filteredServices.length} service(s) found`}
        </span>
      </div>

      {/* Loading Skeleton / Error / Empty State */}
      {isLoading && services.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-64 rounded-2xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
      ) : loadStatus === 'error' ? (
        <KnowledgeBaseErrorBanner
          errorKind={loadErrorKind}
          onRetry={() => void refresh()}
          isRetrying={isLoading}
        />
      ) : loadStatus === 'empty' && services.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <h2 className="text-lg font-semibold text-slate-900 mb-2">
            {t('জ্ঞানকোষে বর্তমানে কোনো সেবা নেই', 'Knowledge Base is currently empty')}
          </h2>
          <p className="text-sm text-slate-600 mb-5 max-w-md mx-auto">
            {t(
              'সফলভাবে জ্ঞানকোষ API-তে সংযুক্ত হওয়া গেছে, তবে এখনো কোনো যাচাইকৃত সরকারি সেবা প্রকাশিত হয়নি।',
              'Connected to the repository Knowledge Base API, but no verified government services are currently published.'
            )}
          </p>
        </div>
      ) : filteredServices.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <h2 className="text-lg font-semibold text-slate-900 mb-2">
            {t('কোনো সেবা পাওয়া যায়নি', 'No matching services found')}
          </h2>
          <p className="text-sm text-slate-600 mb-5 max-w-md mx-auto">
            {t(
              'আপনার নির্বাচিত বিভাগ বা অনুসন্ধানের সাথে কোনো যাচাইকৃত সেবা মেলেনি। অন্য শব্দ দিয়ে চেষ্টা করুন অথবা AI সহায়কের সাথে কথা বলুন।',
              'No verified service matched your current filters. Try a broader query or ask the AI Assistant.'
            )}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('all');
              }}
              className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t('ফিল্টার রিসেট করুন', 'Reset filters')}
            </button>
            <Link
              to={`/assistant?q=${encodeURIComponent(searchQuery || t('সরকারি সেবা সম্পর্কে জানতে চাই', 'Help me find a government service'))}`}
              className="px-4 py-2 rounded-lg bg-[#006A4E] text-white text-sm font-medium hover:bg-[#00543E]"
            >
              {t('AI সহায়ককে জিজ্ঞাসা করুন', 'Ask AI Assistant')}
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredServices.map((svc) => {
            const previewDocs = svc.required_document_ids
              .slice(0, 2)
              .map((id) => docMap.get(id))
              .filter(Boolean);
            const primarySrc = svc.source_ids[0] ? srcMap.get(svc.source_ids[0]) : undefined;

            return (
              <article
                key={svc.id}
                className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col hover:border-[#006A4E]/45 hover:shadow-sm transition-all"
              >
                <p className="text-xs text-slate-500 mb-2">
                  {getCategoryName(svc.category)}
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {svc.application_method === 'online'
                    ? t('অনলাইন আবেদন', 'Online')
                    : svc.application_method === 'in_person'
                      ? t('সরাসরি অফিস', 'In-person')
                      : t('অনলাইন ও অফিস', 'Hybrid')}
                </p>

                <Link to={`/services/${svc.id}`} className="group">
                  <h2 className="text-lg font-semibold text-slate-900 group-hover:text-[#006A4E] transition-colors mb-2">
                    {lang === 'bn' ? svc.name_bn : svc.name_en}
                  </h2>
                </Link>

                <p className="text-sm text-slate-600 leading-relaxed mb-4 line-clamp-2">
                  {lang === 'bn' ? svc.description_bn : svc.description_en}
                </p>

                {previewDocs.length > 0 && (
                  <div className="mb-5 pt-3 border-t border-slate-100">
                    <p className="text-xs font-medium text-slate-500 mb-1.5">
                      {t('প্রয়োজনীয় কাগজপত্র (নমুনা):', 'Documents preview:')}
                    </p>
                    <ul className="space-y-1 text-xs text-slate-700">
                      {previewDocs.map((docItem) => (
                        <li key={docItem!.id} className="truncate">
                          • {lang === 'bn' ? docItem!.name_bn : docItem!.name_en}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="mt-auto pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <VerificationLabel status={svc.verification_status} date={svc.last_verified} />
                    {primarySrc && getSafeHostname(primarySrc.url) && (
                      <a
                        href={getSafeUrl(primarySrc.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 text-xs text-slate-500 hover:text-[#006A4E] truncate inline-flex items-center gap-1"
                      >
                        <span>{getSafeHostname(primarySrc.url)}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    )}
                  </div>

                  <Link
                    to={`/services/${svc.id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#006A4E] hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>{t('বিস্তারিত', 'Details')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
