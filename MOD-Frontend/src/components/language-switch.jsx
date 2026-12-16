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
      className="inline-flex items-center rounded-lg border bg-card p-0.5 text-xs"
    >
      {['en', 'fr'].map((lng) => (
        <button
          key={lng}
          type="button"
          aria-label={t(`language.${lng}`)}
          aria-pressed={current === lng}
          onClick={() => i18n.changeLanguage(lng)}
          className={cn(
            'rounded-md px-2 py-1 font-medium transition-colors',
            current === lng ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {lng.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
