import { Navigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Construction } from 'lucide-react';
import { useAuth } from '@/auth/use-auth';
import { can, findItem } from '@/nav/menus';

// Every menu item opens this until its screen is built.
export default function Placeholder() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module, page } = useParams();
  const item = findItem(module, page);
  if (!item || !can(user, module, item.perm)) return <Navigate to={`/${module}/dashboard`} replace />;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t(`nav.${page}`)}</h1>
      <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-12 text-center">
        <Construction className="size-8 text-muted-foreground" />
        <p className="font-medium">{t('shell.soon')}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{t('shell.soonText')}</p>
      </div>
    </div>
  );
}
