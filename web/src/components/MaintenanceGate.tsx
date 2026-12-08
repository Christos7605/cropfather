import React, { useEffect, useRef, useState } from 'react';
import { Sprout } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { siteInMaintenance } from '../lib/maintenance';
import { Maintenance } from '../pages/Maintenance';

const CHECK_MS = 15000;

export const MaintenanceGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useLanguage();
  const [on, setOn] = useState<boolean | null>(null);
  const lastCheck = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: boolean) => {
      if (!cancelled) setOn(next);
    };
    const refresh = (force: boolean) => {
      const now = Date.now();
      if (!force && now - lastCheck.current < 3000) return;
      lastCheck.current = now;
      siteInMaintenance()
        .then(apply)
        .catch(() => {
          if (!cancelled) setOn((current) => current ?? false);
        });
    };

    refresh(true);
    const slow = window.setTimeout(() => {
      if (!cancelled) setOn((current) => current ?? false);
    }, 4000);
    const id = window.setInterval(() => refresh(true), CHECK_MS);
    const onWake = () => {
      if (document.visibilityState === 'visible') refresh(true);
    };
    const onClick = () => refresh(false);
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    document.addEventListener('click', onClick, true);
    return () => {
      cancelled = true;
      window.clearTimeout(slow);
      window.clearInterval(id);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  if (on === null) {
    return (
      <div className="min-h-screen bg-ground flex items-center justify-center" role="status" aria-label={t('common.loading')}>
        <Sprout className="w-10 h-10 animate-spin text-sage" />
      </div>
    );
  }
  if (on) return <Maintenance />;
  return <>{children}</>;
};
