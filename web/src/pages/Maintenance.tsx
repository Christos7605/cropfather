import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import { LanguageToggle } from '../components/LanguageToggle';
import { BrandMark, SITE_HEADER_CLASS } from '../components/BrandMark';

export const Maintenance: React.FC = () => {
  const { t } = useLanguage();

  return (
    <div className="cf-home min-h-screen flex flex-col">
      <header className={SITE_HEADER_CLASS}>
        <div className="w-full flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark />
            <span className="cf-brand-title text-xl sm:text-2xl text-cf-text tracking-tight">Cropfather</span>
          </div>
          <LanguageToggle />
        </div>
      </header>
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="cf-glass-box rounded-2xl p-8 sm:p-10 max-w-lg w-full text-center space-y-3">
          <h1 className="text-2xl sm:text-3xl font-semibold text-cf-text">{t('maintenance.title')}</h1>
          <p className="text-sm sm:text-base text-cf-muted leading-relaxed">{t('maintenance.body')}</p>
          <p className="text-sm sm:text-base text-cf-text leading-relaxed">{t('maintenance.running')}</p>
        </div>
      </main>
    </div>
  );
};
