import { AlertCircle, CheckCircle2, Clock } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { VerificationStatus } from '../shared/types';

export function VerificationLabel({
  status,
  date,
}: {
  status: VerificationStatus | 'unknown' | 'unverified';
  date?: string | null;
}) {
  const { t } = useLanguage();

  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#006A4E]">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>
          {t('যাচাইকৃত', 'Verified')}
          {date ? ` · ${date}` : ''}
        </span>
      </span>
    );
  }

  if (status === 'outdated') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F42A41]">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>
          {t('হালনাগাদ প্রয়োজন', 'Outdated')}
          {date ? ` · ${date}` : ''}
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span>
        {status === 'unknown' || status === 'unverified'
          ? t('যাচাই করা যায়নি', 'Unverified')
          : t('যাচাই সাপেক্ষ', 'Pending verification')}
        {date ? ` · ${date}` : ''}
      </span>
    </span>
  );
}
