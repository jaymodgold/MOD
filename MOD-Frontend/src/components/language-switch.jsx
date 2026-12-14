import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

// EN | FR pill switch (Stitch design); i18next remembers the choice in this browser.
export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const current = i18n.resolvedLanguage;
  return (
    <div
      role="group"
      aria-label={t('language.label')}
      className="inline-flex items-center rounded-lg border bg-card p-0.5 text-sm shadow-xs"
    >
      {['en', 'fr'].map((lng, i) => (
        <Fragment key={lng}>
          {i > 0 && <span aria-hidden className="px-0.5 text-border">|</span>}
          <button
            type="button"
            aria-label={t(`language.${lng}`)}
            aria-pressed={current === lng}
            onClick={() => i18n.changeLanguage(lng)}
            className={cn(
              'rounded-md px-2.5 py-1 transition-colors',
              current === lng ? 'bg-accent font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {lng.toUpperCase()}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
