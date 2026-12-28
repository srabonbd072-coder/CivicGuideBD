import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Globe, Menu, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { cn } from '../lib/utils';

export function Layout({ children }: { children: ReactNode }) {
  const { lang, toggleLang, t } = useLanguage();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Reset scroll to top only when navigating to a different route pathname
  // (never during in-page chat updates or query parameter cleanup).
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [location.pathname]);

  const navItems = [
    { to: '/', label: t('হোম', 'Home') },
    { to: '/services', label: t('সেবা তালিকা', 'Services') },
    { to: '/assistant', label: t('AI সহায়ক', 'AI Assistant') },
    { to: '/knowledge-base', label: t('জ্ঞানকোষ', 'Ontology') },
    { to: '/admin', label: t('অ্যাডমিন', 'Admin') },
  ];

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Strictly 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <Link
            to="/"
            className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006A4E] rounded"
            style={{ fontFamily: 'var(--font-latin)' }}
          >
            CivicGuide <span className="text-[#006A4E]">BD</span>
          </Link>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  'whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors duration-150',
                  isActive(item.to)
                    ? 'border-[#006A4E] text-[#006A4E]'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {/* Zone 3: Single primary action / language switch */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={t('ইংরেজি ভাষায় পরিবর্তন করুন', 'Switch to Bangla')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006A4E]"
            >
              <Globe className="w-3.5 h-3.5 text-[#006A4E]" />
              <span>{lang === 'bn' ? 'EN' : 'বাংলা'}</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle Menu"
              className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer Navigation */}
        {mobileMenuOpen && (
          <nav className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  'block px-3 py-2.5 rounded-lg text-sm font-medium transition-colors',
                  isActive(item.to)
                    ? 'bg-[#006A4E]/10 text-[#006A4E]'
                    : 'text-slate-700 hover:bg-slate-50'
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {/* Quiet Editorial Footer with Official Disclaimer */}
      <footer className="border-t border-slate-200 bg-white mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pb-8 border-b border-slate-100">
            <div className="md:col-span-5">
              <div
                className="text-lg font-bold tracking-tight text-slate-900 mb-3"
                style={{ fontFamily: 'var(--font-latin)' }}
              >
                CivicGuide <span className="text-[#006A4E]">BD</span>
              </div>
              <p className="text-sm text-slate-600 max-w-md leading-relaxed">
                {t(
                  'বাংলাদেশের নাগরিকদের জন্য যাচাইকৃত সরকারি সেবার জ্ঞানকোষ ও উৎসভিত্তিক ন্যাভিগেশন প্ল্যাটফর্ম। এটি কোনো সরকারি ওয়েবসাইট নয়; সকল চূড়ান্ত আবেদন সংশ্লিষ্ট সরকারি পোর্টালে সম্পন্ন করুন।',
                  'A source-grounded civic knowledge base helping Bangladeshi citizens navigate official procedures. This platform is not a government website; always submit final applications on official .gov.bd portals.'
                )}
              </p>
            </div>

            <div className="md:col-span-3">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                {t('নেভিগেশন', 'Navigation')}
              </h3>
              <ul className="space-y-2 text-sm text-slate-600">
                {navItems.map((item) => (
                  <li key={item.to}>
                    <Link to={item.to} className="hover:text-[#006A4E] transition-colors">
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="md:col-span-4">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                {t('প্রধান সরকারি পোর্টালসমূহ', 'Official Government Portals')}
              </h3>
              <ul className="space-y-2 text-sm text-slate-600">
                <li>
                  <a
                    href="https://bdris.gov.bd/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#006A4E] transition-colors"
                  >
                    bdris.gov.bd — {t('জন্ম ও মৃত্যু নিবন্ধন', 'Birth & Death Registration')}
                  </a>
                </li>
                <li>
                  <a
                    href="https://services.nidw.gov.bd/nid-pub/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#006A4E] transition-colors"
                  >
                    services.nidw.gov.bd — {t('নির্বাচন কমিশন (NID)', 'Election Commission (NID)')}
                  </a>
                </li>
                <li>
                  <a
                    href="https://www.epassport.gov.bd/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#006A4E] transition-colors"
                  >
                    epassport.gov.bd — {t('ই-পাসপোর্ট পোর্টাল', 'e-Passport Portal')}
                  </a>
                </li>
                <li>
                  <a
                    href="https://pcc.police.gov.bd/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#006A4E] transition-colors"
                  >
                    pcc.police.gov.bd — {t('পুলিশ ক্লিয়ারেন্স', 'Police Clearance')}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-500">
            <p>
              © 2026 CivicGuide BD.{' '}
              {t(
                'সকল তথ্য কেবল নির্দেশনামূলক; চূড়ান্ত ফি ও নিয়ম সরকারি পোর্টালে যাচাই করুন।',
                'Informational guidance only; verify final fees and regulations on official portals.'
              )}
            </p>
            <p className="tabular-nums">
              {t('তথ্য উৎস: .gov.bd পোর্টাল', 'Sources: Official .gov.bd portals')}
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
