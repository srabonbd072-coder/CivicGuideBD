import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

import { getSafeHostname, getSafeUrl } from '../shared/urlValidation';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export { getSafeUrl, getSafeHostname };

export function formatBengaliDate(isoDate: string, lang: 'bn' | 'en'): string {
  if (!isoDate) return lang === 'bn' ? 'অজানা' : 'Unknown';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function toBnDigits(value: number | string): string {
  const digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(value).replace(/\d/g, (d) => digits[Number(d)] ?? d);
}
