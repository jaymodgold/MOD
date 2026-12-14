import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/auth/use-auth';

export default function NoAccess() {
  const { t } = useTranslation();
  const { logout } = useAuth();
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-xl font-semibold">{t('shell.noAccess')}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t('shell.noAccessText')}</p>
      <Button variant="outline" onClick={() => logout.mutate()}>
        {t('home.signOut')}
      </Button>
    </main>
  );
}
