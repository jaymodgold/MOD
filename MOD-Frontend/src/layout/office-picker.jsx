import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Building2 } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { useOffice } from './use-office';

const ALL = 'all';

export function OfficePicker() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const { seesAll, officeId, setOffice } = useOffice();
  const listable = seesAll && can(user, module, 'setup.view');
  const offices = useQuery({
    queryKey: ['locations', 'active'],
    queryFn: async ({ signal }) => (await api('/locations?status=active', { signal })).data,
    enabled: listable,
    staleTime: 5 * 60_000,
  });

  if (!listable) {
    if (!user.location) return null;
    return (
      <span className="hidden items-center gap-2 text-sm text-muted-foreground sm:flex">
        <Building2 className="size-4" /> {user.location.name}
      </span>
    );
  }
  return (
    <Select value={officeId == null ? ALL : String(officeId)} onValueChange={(v) => setOffice(v === ALL ? null : Number(v))}>
      <SelectTrigger className="w-44 rounded-lg bg-card data-[size=default]:h-9" aria-label={t('shell.office')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('shell.allOffices')}</SelectItem>
        {(offices.data ?? []).map((o) => (
          <SelectItem key={o.id} value={String(o.id)}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
