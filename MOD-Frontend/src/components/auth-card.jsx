import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '@/components/language-switch';
import { cn } from '@/lib/utils';

// Sign-in / password page from the Stitch design: EN|FR switch top right, logo tile,
// centred card. Built on theme colours, so it follows light and dark mode.
// `slate` is the Stitch sign-in for tablet and desktop (20px title, 36px fields, 112px logo with 28px below);
// without it, and on phones, the Material variant is used (as Stitch's phone sign-in and Change password).
export function AuthCard({ title, subtitle, children, slate = false }) {
  const { t } = useTranslation();
  return (
    <div className={cn('flex min-h-svh flex-col bg-muted/40', slate && 'sm:bg-background')}>
      <header className="flex w-full justify-end p-4 sm:p-6">
        <LanguageSwitch slate={slate} />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
        <img
          src="/logo.png"
          alt={t('app.name')}
          className={cn('mb-6 size-24 select-none rounded-xl shadow-sm sm:size-28', slate && 'sm:mb-7')}
        />
        <div className="w-full max-w-[400px] rounded-lg border bg-card p-6 text-card-foreground shadow-sm sm:p-7">
          <div className="mb-6">
            <h1 className={cn('text-2xl font-semibold tracking-[-0.01em]', slate && 'sm:text-xl sm:tracking-tight')}>{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

export function FieldError({ children }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}
