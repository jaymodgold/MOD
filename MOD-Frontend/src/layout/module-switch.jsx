import { useLocation, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/use-auth';
import { can, findItem } from '@/nav/menus';
import { cn } from '@/lib/utils';

// Bullion | Jewellery switch. Keeps the same screen when the other module has it.
export function ModuleSwitch({ className }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (user.modules.length < 2) return null;

  const go = (m) => {
    if (m === module) return;
    localStorage.setItem('mod-module', m);
    const key = pathname.split('/')[2];
    const item = findItem(m, key);
    navigate(`/${m}/${item && can(user, m, item.perm) ? key : 'dashboard'}`);
  };

  return (
    <div role="group" aria-label={t('shell.module')} className={cn('inline-flex rounded-lg border bg-muted p-1', className)}>
      {user.modules.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={m === module}
          onClick={() => go(m)}
          className={cn(
            'flex-1 rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
            m === module ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t(`modules.${m}`)}
        </button>
      ))}
    </div>
  );
}
