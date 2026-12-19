import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { longDate } from '@/lib/format';
import { Field, FormScreen } from '../setup/common';
import { Segmented } from '../rates/chart';
import { PCT, isAdmin, pct } from './roles';
import { SettingDialog, SettingsTable } from './settings';
import { DateInput } from '@/components/date-input';

// Rates tab (Stitch "Swap rates and party settings"): default swap rates by metal and office
// (newest first; Admin adds a new one, which applies from its date) and every party's own terms.

const ALL_OFFICES = '__all';

function NewRate({ onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [v, setV] = useState({ metal: 'gold', location_id: ALL_OFFICES, long_pct: '', short_pct: '', effective_at: '' });
  const [errors, setErrors] = useState({});
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x?.target ? x.target.value : x }));
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data });
  const save = useMutation({
    mutationFn: (body) => api('/bullion/swap/rates', { method: 'POST', body }),
    onSuccess: () => (toast.success(t('swap.rateSaved')), qc.invalidateQueries({ queryKey: ['swap'] }), onClose()),
  });
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    for (const k of ['long_pct', 'short_pct']) if (!PCT.test(v[k]) || Math.abs(Number(v[k])) > 100) fe[k] = t('swap.badPct');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    save.mutate({
      metal: v.metal,
      location_id: v.location_id === ALL_OFFICES ? null : Number(v.location_id),
      long_pct: v.long_pct,
      short_pct: v.short_pct,
      ...(v.effective_at && { effective_at: new Date(`${v.effective_at}T00:00:00`).toISOString() }),
    });
  };
  return (
    <FormScreen open title={t('swap.newRate')} description={t('swap.newRateText')} onClose={onClose} saving={save.isPending} saveLabel={t('setup.save')} onSubmit={submit}>
      <Field id="r_metal" label={t('reception.metal')}>
        <Segmented label={t('reception.metal')} value={v.metal} onChange={set('metal')} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} />
      </Field>
      <Field id="r_office" label={t('reception.office')}>
        <Select value={v.location_id} onValueChange={(x) => x && set('location_id')(x)}>
          <SelectTrigger id="r_office" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value={ALL_OFFICES}>{t('swap.allOffices')}</SelectItem>
            {(offices.data ?? []).map((o) => (
              <SelectItem key={o.id} value={String(o.id)}>
                {o.name} ({o.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="r_long" label={t('swap.longPct')} error={errors.long_pct}>
          <Input id="r_long" inputMode="decimal" value={v.long_pct} onChange={(e) => set('long_pct')(e.target.value.replace(',', '.'))} />
        </Field>
        <Field id="r_short" label={t('swap.shortPct')} error={errors.short_pct}>
          <Input id="r_short" inputMode="decimal" value={v.short_pct} onChange={(e) => set('short_pct')(e.target.value.replace(',', '.'))} />
        </Field>
      </div>
      <Field id="r_from" label={t('swap.effective')} hint={t('swap.effectiveHint')}>
        <DateInput id="r_from" value={v.effective_at} onChange={set('effective_at')} />
      </Field>
    </FormScreen>
  );
}

export default function Rates() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null); // {current} or {} for new
  const rates = useQuery({ queryKey: ['swap', 'rates'], queryFn: async () => (await api('/bullion/swap/rates')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data });
  const settings = useQuery({ queryKey: ['swap', 'settings'], queryFn: async () => (await api('/bullion/swap/settings')).data });
  const officeName = (id) => (id == null ? t('swap.allOffices') : (offices.data ?? []).find((o) => o.id === id)?.name ?? `#${id}`);
  // The rate in force now per metal and office is the newest one already effective.
  const now = rates.dataUpdatedAt;
  const inForce = new Set();
  const seen = new Set();
  for (const r of rates.data ?? []) {
    const k = `${r.metal}|${r.location_id}`;
    if (!seen.has(k) && new Date(r.effective_at).getTime() <= now) {
      seen.add(k);
      inForce.add(r.id);
    }
  }
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{t('swap.defaultRates')}</h2>
            <p className="text-sm text-muted-foreground">{t('swap.defaultRatesText')}</p>
          </div>
          {isAdmin(user) && (
            <Button variant="outline" onClick={() => setAdding(true)}>
              <Plus /> {t('swap.newRate')}
            </Button>
          )}
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('reception.metal')}</th>
                <th className="px-3 py-2 font-medium">{t('reception.office')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('swap.longPct')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('swap.shortPct')}</th>
                <th className="px-3 py-2 font-medium">{t('swap.effective')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(rates.data ?? []).map((r) => (
                <tr key={r.id} className={inForce.has(r.id) ? '' : 'text-muted-foreground'}>
                  <td className="px-3 py-2">{t(`metal.${r.metal}`)}</td>
                  <td className="px-3 py-2">{officeName(r.location_id)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pct(r.long_pct)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pct(r.short_pct)}</td>
                  <td className="px-3 py-2">
                    {longDate(r.effective_at)}
                    {inForce.has(r.id) && <span className="ml-2 rounded bg-success-soft px-1.5 py-0.5 text-[11px] font-medium text-success">{t('swap.inForce')}</span>}
                  </td>
                </tr>
              ))}
              {!rates.data?.length && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">{rates.isPending ? '…' : t('swap.noRates')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{t('swap.partySettings')}</h2>
            <p className="text-sm text-muted-foreground">{t('swap.partySettingsText')}</p>
          </div>
          {can(user, 'bullion', 'bullion.swap.manage') && (
            <Button variant="outline" onClick={() => setEditing({})}>
              <Plus /> {t('swap.newSetting')}
            </Button>
          )}
        </div>
        <SettingsTable rows={settings.data ?? []} showParty onEdit={(s) => setEditing({ current: s })} empty={settings.isPending ? '…' : t('swap.noSettings')} />
      </section>
      {adding && <NewRate onClose={() => setAdding(false)} />}
      {editing && <SettingDialog open onClose={() => setEditing(null)} party={editing.current?.party ?? null} current={editing.current} />}
    </div>
  );
}
