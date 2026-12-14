import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { ALL } from './defs';

// The filters a report asks for. Each writes its value through `set(name, value)`.

function Pick({ label, value, onChange, options, all = true, placeholder }) {
  const { t } = useTranslation();
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className="w-full sm:w-48" aria-label={label}>
        <SelectValue placeholder={placeholder ?? label} />
      </SelectTrigger>
      <SelectContent position="popper">
        {all && <SelectItem value={ALL}>{t('invoices.allOf', { what: label })}</SelectItem>}
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const val = (t, v) => t(`reports.values.${v}`, { defaultValue: v });

export function Filters({ def, v, set }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const has = (f) => def.filters.includes(f);
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: has('office') && allOffices });
  const parties = useQuery({ queryKey: ['parties', 'active-all'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data, enabled: has('party') });
  const facets = useQuery({ queryKey: ['reports', 'audit-facets'], queryFn: async () => (await api('/bullion/reports/audit-log/facets')).data, enabled: has('user') });
  const accounts = useQuery({ queryKey: ['cash', 'accounts', false], queryFn: async () => (await api('/bullion/accounts?page_size=200&status=active')).data, enabled: has('account') });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {has('account') && (
        <Pick label={t('reports.account')} all={false} placeholder={t('reports.pickAccount')} value={v.account} onChange={(x) => set('account', x)} options={(accounts.data ?? []).map((a) => [String(a.id), `${a.name} (${a.currency_code})`])} />
      )}
      {has('period') && (
        <>
          <Input type="date" aria-label={t('reports.from')} className="w-full sm:w-40" value={v.from} onChange={(e) => set('from', e.target.value)} />
          <Input type="date" aria-label={t('reports.to')} className="w-full sm:w-40" value={v.to} onChange={(e) => set('to', e.target.value)} />
        </>
      )}
      {has('date') && <Input type="date" aria-label={t('reports.date')} className="w-full sm:w-40" value={v.date} onChange={(e) => set('date', e.target.value)} />}
      {has('user') && <Pick label={t('reports.audit.user')} value={v.user} onChange={(x) => set('user', x)} options={(facets.data?.users ?? []).map((u) => [String(u.id), u.name])} />}
      {has('table') && <Pick label={t('reports.audit.record')} value={v.table} onChange={(x) => set('table', x)} options={(facets.data?.tables ?? []).map((x) => [x, t(`reports.audit.tables.${x}`, { defaultValue: x.replaceAll('_', ' ') })])} />}
      {has('action') && <Pick label={t('reports.audit.action')} value={v.action} onChange={(x) => set('action', x)} options={(facets.data?.actions ?? []).map((x) => [x, t(`reports.audit.actions.${x}`, { defaultValue: x.replaceAll('_', ' ') })])} />}
      {has('invoice_type') && <Pick label={t('reports.col.invoice_type')} value={v.invoice_type} onChange={(x) => set('invoice_type', x)} options={['purchase', 'sale'].map((x) => [x, val(t, x)])} />}
      {has('status') && <Pick label={t('reports.col.status')} value={v.status} onChange={(x) => set('status', x)} options={['provisional', 'final', 'cancelled'].map((x) => [x, val(t, x)])} />}
      {has('metal') && <Pick label={t('reports.col.metal')} value={v.metal} onChange={(x) => set('metal', x)} options={['gold', 'silver'].map((x) => [x, val(t, x)])} />}
      {has('held') && <Pick label={t('reports.col.owner')} value={v.held} onChange={(x) => set('held', x)} options={['company', 'others'].map((x) => [x, t(`reports.held.${x}`)])} />}
      {has('party') && <Pick label={t('reports.col.party')} value={v.party} onChange={(x) => set('party', x)} options={(parties.data ?? []).map((p) => [String(p.id), p.name])} />}
      {has('office') && allOffices && <Pick label={t('reports.col.office')} value={v.office} onChange={(x) => set('office', x)} options={(offices.data ?? []).map((o) => [String(o.id), o.code])} />}
    </div>
  );
}
