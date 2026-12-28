import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { KnowledgeLoadErrorKind } from '../contexts/KnowledgeBaseContext';

interface KnowledgeBaseErrorBannerProps {
  errorKind: KnowledgeLoadErrorKind | null;
  onRetry: () => void;
  isRetrying?: boolean;
  compact?: boolean;
}

export function KnowledgeBaseErrorBanner({
  errorKind,
  onRetry,
  isRetrying = false,
  compact = false,
}: KnowledgeBaseErrorBannerProps) {
  const { t } = useLanguage();

  let titleBn = 'সরকারি জ্ঞানকোষ লোড করা যায়নি';
  let titleEn = 'Unable to load the Knowledge Base';
  let descBn = 'এই মুহূর্তে যাচাইকৃত জ্ঞানকোষ থেকে তথ্য আনা যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।';
  let descEn = 'Verified service data could not be retrieved right now. Please try again.';

  if (errorKind === 'network') {
    titleBn = 'নেটওয়ার্ক সংযোগ সমস্যা';
    titleEn = 'Network connection error';
    descBn = 'ইন্টারনেট সংযোগ বা সার্ভারে পৌঁছানো যাচ্ছে না। অনুগ্রহ করে সংযোগ পরীক্ষা করে পুনরায় চেষ্টা করুন।';
    descEn = 'Could not reach the Knowledge Base API due to a network issue. Check your connection and retry.';
  } else if (errorKind === 'unavailable_503') {
    titleBn = 'জ্ঞানকোষ সেবা সাময়িকভাবে অনুপলব্ধ (503)';
    titleEn = 'Knowledge Base temporarily unavailable (503)';
    descBn = 'সার্ভার জ্ঞানকোষ বর্তমানে সাড়া দিচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।';
    descEn = 'The Knowledge Base API is temporarily unavailable. Please retry shortly.';
  } else if (errorKind === 'invalid_response') {
    titleBn = 'জ্ঞানকোষের ডেটা বিন্যাস সঠিক নয়';
    titleEn = 'Invalid Knowledge Base response';
    descBn = 'সার্ভার থেকে অপ্রত্যাশিত বা অসম্পূর্ণ ডেটা পাওয়া গেছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
    descEn = 'Received an unexpected or malformed response from the Knowledge Base API. Please retry.';
  } else if (errorKind === 'permission_denied') {
    titleBn = 'জ্ঞানকোষ অ্যাক্সেসের অনুমতি নেই';
    titleEn = 'Permission denied loading Knowledge Base';
    descBn = 'নিরাপত্তা নীতির কারণে তথ্য পড়া যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
    descEn = 'Access policy blocked reading the Knowledge Base API. Please retry.';
  }

  return (
    <div
      role="alert"
      className={
        compact
          ? 'bg-red-50 border border-red-200 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3'
          : 'bg-white rounded-2xl border border-red-200 p-8 sm:p-10 text-center'
      }
    >
      <div className={compact ? 'flex items-start gap-3 min-w-0' : 'flex flex-col items-center'}>
        <AlertTriangle
          className={
            compact
              ? 'w-5 h-5 text-[#F42A41] shrink-0 mt-0.5'
              : 'w-9 h-9 text-[#F42A41] mb-3'
          }
        />
        <div className="min-w-0">
          <h2 className={compact ? 'text-sm font-semibold text-red-900' : 'text-lg font-semibold text-slate-900 mb-1.5'}>
            {t(titleBn, titleEn)}
          </h2>
          <p className={compact ? 'text-xs text-red-800/90 mt-0.5' : 'text-sm text-slate-600 max-w-md mx-auto mb-5'}>
            {t(descBn, descEn)}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onRetry}
        disabled={isRetrying}
        className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#006A4E] text-white text-xs sm:text-sm font-semibold hover:bg-[#00543E] disabled:opacity-60 whitespace-nowrap shrink-0"
      >
        <RefreshCw className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
        <span>
          {isRetrying
            ? t('পুনরায় চেষ্টা হচ্ছে...', 'Retrying...')
            : t('পুনরায় চেষ্টা করুন', 'Retry')}
        </span>
      </button>
    </div>
  );
}
