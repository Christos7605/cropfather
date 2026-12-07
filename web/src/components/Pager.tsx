import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export const PAGE_SIZE = 10;

export function pageCount(total: number, size = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

export function pageSlice<T>(items: T[], page: number, size = PAGE_SIZE): T[] {
  const pages = pageCount(items.length, size);
  const current = Math.min(Math.max(page, 1), pages);
  const start = (current - 1) * size;
  return items.slice(start, start + size);
}

export const Pager: React.FC<{ page: number; pages: number; onPage: (page: number) => void }> = ({
  page,
  pages,
  onPage,
}) => {
  const { t } = useLanguage();
  if (pages <= 1) return null;
  const current = Math.min(Math.max(page, 1), pages);
  return (
    <nav className="flex items-center justify-between gap-3" aria-label={t('common.pager.label')}>
      <button
        type="button"
        disabled={current <= 1}
        onClick={() => onPage(current - 1)}
        className="cf-btn-glass-sage px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1 disabled:opacity-40"
      >
        <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        {t('common.pager.previous')}
      </button>
      <p className="text-sm text-cf-muted tabular-nums">
        {t('common.pager.status', { page: current, pages })}
      </p>
      <button
        type="button"
        disabled={current >= pages}
        onClick={() => onPage(current + 1)}
        className="cf-btn-glass-sage px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1 disabled:opacity-40"
      >
        {t('common.pager.next')}
        <ChevronRight className="w-4 h-4" aria-hidden="true" />
      </button>
    </nav>
  );
};
