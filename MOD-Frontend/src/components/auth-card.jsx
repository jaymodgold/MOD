import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '@/components/language-switch';

// Sign-in / password page from the Stitch design: EN|FR switch top right, logo tile,
// centred card. Built on theme colours, so it follows light and dark mode.
export function AuthCard({ title, subtitle, children }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <header className="flex w-full justify-end p-4 sm:p-6">
        <LanguageSwitch />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
        <img
          src="/logo.png"
          alt={t('app.name')}
          className="mb-8 size-24 select-none rounded-2xl shadow-sm ring-1 ring-border sm:size-28"
        />
        <div className="w-full max-w-[400px] rounded-xl border bg-card p-6 text-card-foreground shadow-sm sm:p-7">
          <div className="mb-6">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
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
