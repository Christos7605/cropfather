import React from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LogOut, User as UserIcon, Map as MapIcon, LayoutDashboard } from 'lucide-react';
import { confirmLeave } from '../lib/navigationGuard';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { LanguageToggle } from './LanguageToggle';
import { BrandMark, SITE_HEADER_CLASS } from './BrandMark';
import { HeaderMenu, headerMenuItem } from './HeaderMenu';
import { supabase } from '../lib/supabase';

const SECTION_KEYS = {
  '/dashboard': 'nav.dashboard',
  '/map': 'nav.map',
  '/profile': 'nav.profile',
  '/farm-profile': 'nav.farmProfile',
} as const;

export const AppLayout: React.FC = () => {
  const { isAnonymous, signOut } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();

  const path = location.pathname;
  const sectionKey = path.endsWith('/questionnaire')
    ? 'nav.questionnaire'
    : path.startsWith('/prediction')
      ? 'nav.prediction'
      : path.startsWith('/fields/')
        ? 'nav.field'
        : SECTION_KEYS[path as keyof typeof SECTION_KEYS];
  const sectionLabel = sectionKey ? t(sectionKey) : 'Field Shift';

  const places = [
    { path: '/dashboard', label: t('nav.dashboard'), Icon: LayoutDashboard },
    { path: '/map', label: t('nav.map'), Icon: MapIcon },
    { path: '/profile', label: t('nav.profile'), Icon: UserIcon },
  ];

  const handleSignOut = async () => {
    if (!confirmLeave()) return;
    if (isAnonymous && !window.confirm(t('layout.leaveGuestConfirm'))) return;

    if (isAnonymous) {
      // A guest can never return to this session, so remove the guest and everything they created
      const { error } = await supabase.rpc('delete_my_account');
      if (error) console.warn('Guest cleanup failed, the nightly cleanup will remove it:', error.message);
    }
    await signOut();
    navigate(isAnonymous ? '/' : '/login', { replace: true });
  };

  return (
    <div className="min-h-screen flex flex-col">
      <header className={SITE_HEADER_CLASS}>
        <div className="w-full flex items-center justify-between">
          <Link
            to="/dashboard"
            className="flex items-center gap-3 group cursor-pointer min-w-0"
            onClick={(e) => {
              if (!confirmLeave()) e.preventDefault();
            }}
          >
            <BrandMark />
            <span className="leading-tight min-w-0">
              <span className="cf-brand-title text-xl sm:text-2xl text-cf-text tracking-tight block truncate">
                Cropfather
              </span>
              <span className="text-xs text-cf-muted font-medium block truncate">{sectionLabel}</span>
            </span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <nav className="hidden lg:flex items-center gap-2" aria-label={t('nav.places')}>
            {places.map(({ path: to, label, Icon }) => {
              const current = path === to;
              return (
                <button
                  key={to}
                  type="button"
                  onClick={() => confirmLeave() && navigate(to)}
                  className={`${current ? 'cf-btn-primary' : 'cf-btn-secondary'} px-3.5 py-2 rounded-xl text-sm flex items-center gap-2 cursor-pointer`}
                  aria-label={label}
                  aria-current={current ? 'page' : undefined}
                >
                  <Icon className={`w-4 h-4 ${current ? '' : 'text-cf-primary'}`} />
                  <span className={`font-medium ${current ? '' : 'text-cf-text'}`}>{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="hidden lg:flex items-center gap-2.5">
            <LanguageToggle />

            <button
              onClick={handleSignOut}
              className="cf-glass-pill hover:border-red-400/50 text-red-700 p-2 rounded-xl transition-colors cursor-pointer"
              title={isAnonymous ? t('layout.exitGuest') : t('layout.signOut')}
              aria-label={isAnonymous ? t('layout.exitGuest') : t('layout.signOut')}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          <HeaderMenu labelOpen={t('common.openMenu')} labelClose={t('common.closeMenu')} closeKey={location.pathname} hideFrom="lg">
            <nav className="flex flex-col gap-2" aria-label={t('nav.places')}>
              {places.map(({ path: to, label, Icon }) => {
                const current = path === to;
                return (
                  <button
                    key={to}
                    type="button"
                    onClick={() => confirmLeave() && navigate(to)}
                    className={current ? 'cf-btn-primary w-full px-3.5 py-2.5 rounded-xl text-sm flex items-center gap-2 text-left cursor-pointer' : headerMenuItem}
                    aria-current={current ? 'page' : undefined}
                  >
                    <Icon className={`w-4 h-4 ${current ? '' : 'text-cf-primary'}`} />
                    <span className={`font-medium ${current ? '' : 'text-cf-text'}`}>{label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="flex items-center justify-between gap-3 px-1">
              <span className="text-sm text-cf-muted">{t('common.language')}</span>
              <LanguageToggle />
            </div>
            <button
              onClick={handleSignOut}
              className="w-full px-3.5 py-2.5 rounded-xl text-sm flex items-center gap-2 text-red-700 border border-red-200/80 bg-white/60 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span className="font-medium">{isAnonymous ? t('layout.exitGuest') : t('layout.signOut')}</span>
            </button>
          </HeaderMenu>
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col">
        <Outlet />
      </main>
    </div>
  );
};