import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { DateRange } from '@/components/filters';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { ALL } from './defs';

// The filters a report asks for. Each writes its value through `set(name, value)`.

// A filter with its label above, as in the Stitch report filter card.
function Lab({ label, children }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function Pick({ label, value, onChange, options, all = true, allLabel, placeholder }) {
  const { t } = useTranslation();
  return (
    <Lab label={label}>
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue placeholder={placeholder ?? label} />
      </SelectTrigger>
      <SelectContent position="popper">
        {all && <SelectItem value={ALL}>{allLabel ?? t('invoices.allOf', { what: label })}</SelectItem>}
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    </Lab>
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
    <div className="grid gap-4 rounded-lg border bg-card p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4 [&_[data-slot=input]]:h-10 [&_[data-slot=select-trigger]]:h-10!">
      {has('account') && (
        <Pick label={t('reports.account')} all={false} placeholder={t('reports.pickAccount')} value={v.account} onChange={(x) => set('account', x)} options={(accounts.data ?? []).map((a) => [String(a.id), `${a.name} (${a.currency_code})`])} />
      )}
      {has('period') && (
        <>
          <Lab label={def.key === 'profit-loss' ? t('reports.period') : t('reports.dateRange')}>
            <DateRange
              from={v.from}
              to={v.to}
              label={def.key === 'profit-loss' ? t('reports.period') : t('reports.dateRange')}
              className="h-10 w-full"
              onChange={({ from, to }) => {
                set('from', from ?? '');
                set('to', to ?? '');
              }}
            />
          </Lab>
        </>
      )}
      {has('date') && (
        <Lab label={t('reports.date')}>
          <Input type="date" aria-label={t('reports.date')} className="w-full" value={v.date} onChange={(e) => set('date', e.target.value)} />
        </Lab>
      )}
      {has('user') && <Pick label={t('reports.audit.user')} allLabel={t('reports.all.users')} value={v.user} onChange={(x) => set('user', x)} options={(facets.data?.users ?? []).map((u) => [String(u.id), u.name])} />}
      {has('table') && <Pick label={t('reports.audit.recordType')} allLabel={t('reports.all.records')} value={v.table} onChange={(x) => set('table', x)} options={(facets.data?.tables ?? []).map((x) => [x, t(`reports.audit.tables.${x}`, { defaultValue: x.replaceAll('_', ' ') })])} />}
      {has('action') && <Pick label={t('reports.audit.action')} allLabel={t('reports.all.actions')} value={v.action} onChange={(x) => set('action', x)} options={(facets.data?.actions ?? []).map((x) => [x, t(`reports.audit.actions.${x}`, { defaultValue: x.replaceAll('_', ' ') })])} />}
      {has('invoice_type') && <Pick label={t('reports.col.invoice_type')} allLabel={t('reports.all.types')} value={v.invoice_type} onChange={(x) => set('invoice_type', x)} options={['purchase', 'sale'].map((x) => [x, val(t, x)])} />}
      {has('status') && <Pick label={t('reports.col.status')} allLabel={t('reports.all.statuses')} value={v.status} onChange={(x) => set('status', x)} options={['provisional', 'final', 'cancelled'].map((x) => [x, val(t, x)])} />}
      {has('metal') && <Pick label={t('reports.col.metal')} allLabel={t('reports.all.metals')} value={v.metal} onChange={(x) => set('metal', x)} options={['gold', 'silver'].map((x) => [x, val(t, x)])} />}
      {has('held') && <Pick label={t('reports.col.owner')} allLabel={t('reports.all.stock')} value={v.held} onChange={(x) => set('held', x)} options={['company', 'others'].map((x) => [x, t(`reports.held.${x}`)])} />}
      {has('party') && <Pick label={t('reports.col.party')} allLabel={t('reports.all.parties')} value={v.party} onChange={(x) => set('party', x)} options={(parties.data ?? []).map((p) => [String(p.id), p.name])} />}
      {has('office') && allOffices && <Pick label={t('reports.col.office')} allLabel={t('reports.all.offices')} value={v.office} onChange={(x) => set('office', x)} options={(offices.data ?? []).map((o) => [String(o.id), o.code])} />}
    </div>
  );
}
