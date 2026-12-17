import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Pencil, Plus, Power } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { Field, FormDialog } from '../setup/common';
import { Segmented } from '../rates/chart';
import { PCT, pct } from './roles';

// Party swap settings (Stitch "Swap rates and party settings" pop-up): one active per party and
// metal; saving replaces it. Used on the Swap page's Rates tab and on the party profile.

const MANAGE = 'bullion.swap.manage';
const BASE = '__base';

function Pick({ id, value, onChange, options, placeholder }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Pop-up to set a party's swap terms; `party` fixed, or chosen when null. */
export function SettingDialog({ open, onClose, party, current }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [v, setV] = useState(() => ({
    party_id: party ? String(party.id) : '',
    metal: current?.metal ?? 'gold',
    swap_basis: current?.swap_basis ?? 'invoice',
    free_days: String(current?.free_days ?? 0),
    rate_session: current?.rate_session ?? 'pm',
    long_pct: current?.long_pct != null ? String(Number(current.long_pct)) : '',
    short_pct: current?.short_pct != null ? String(Number(current.short_pct)) : '',
    currency_code: current?.currency_code ?? '',
  }));
  const [errors, setErrors] = useState({});
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x?.target ? x.target.value : x }));
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data, enabled: open && !party });
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data, enabled: open });
  const save = useMutation({
    mutationFn: (body) => api(`/bullion/swap/parties/${v.party_id}/settings`, { method: 'PUT', body }),
    onSuccess: () => {
      toast.success(t('swap.settingSaved'));
      qc.invalidateQueries({ queryKey: ['swap'] });
      onClose();
    },
  });
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    if (!v.party_id) fe.party_id = t('signIn.required');
    if (!/^\d+$/.test(v.free_days)) fe.free_days = t('swap.badDays');
    for (const k of ['long_pct', 'short_pct']) if (v[k] && (!PCT.test(v[k]) || Math.abs(Number(v[k])) > 100)) fe[k] = t('swap.badPct');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    save.mutate({
      metal: v.metal,
      swap_basis: v.swap_basis,
      free_days: Number(v.free_days),
      rate_session: v.rate_session,
      long_pct: v.long_pct || null,
      short_pct: v.short_pct || null,
      currency_code: v.swap_basis === 'net_position' && v.currency_code ? v.currency_code : null,
    });
  };
  return (
    <FormDialog open={open} title={party ? t('swap.settingsFor', { name: party.name }) : t('swap.newSetting')} description={t('swap.settingsText')} onClose={onClose} saving={save.isPending} saveLabel={t('setup.save')} onSubmit={submit}>
      {!party && (
        <Field id="sw_party" label={t('invoices.party')} error={errors.party_id}>
          <SearchSelect id="sw_party" value={v.party_id} onChange={set('party_id')} options={(parties.data ?? []).map((p) => partyOptionsOf([p])[0])} placeholder={t('swap.pickParty')} />
        </Field>
      )}
      <Field id="sw_metal" label={t('reception.metal')}>
        <Segmented label={t('reception.metal')} value={v.metal} onChange={current ? () => {} : set('metal')} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} />
      </Field>
      <Field id="sw_basis" label={t('swap.basis')} hint={t(`swap.basisHint.${v.swap_basis}`)}>
        <Segmented label={t('swap.basis')} value={v.swap_basis} onChange={set('swap_basis')} options={['invoice', 'net_position'].map((b) => ({ value: b, label: t(`swap.bases.${b}`) }))} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="sw_days" label={t('swap.freeDays')} error={errors.free_days}>
          <Input id="sw_days" inputMode="numeric" value={v.free_days} onChange={set('free_days')} />
        </Field>
        <Field id="sw_session" label={t('swap.session')}>
          <Segmented label={t('swap.session')} value={v.rate_session} onChange={set('rate_session')} options={['am', 'pm'].map((s) => ({ value: s, label: s.toUpperCase() }))} />
        </Field>
        <Field id="sw_long" label={t('swap.ownLong')} error={errors.long_pct}>
          <Input id="sw_long" inputMode="decimal" placeholder={t('swap.emptyDefault')} value={v.long_pct} onChange={(e) => set('long_pct')(e.target.value.replace(',', '.'))} />
        </Field>
        <Field id="sw_short" label={t('swap.ownShort')} error={errors.short_pct}>
          <Input id="sw_short" inputMode="decimal" placeholder={t('swap.emptyDefault')} value={v.short_pct} onChange={(e) => set('short_pct')(e.target.value.replace(',', '.'))} />
        </Field>
      </div>
      {v.swap_basis === 'net_position' && (
        <Field id="sw_currency" label={t('fixing.currency')} hint={t('swap.currencyHint')}>
          <Pick id="sw_currency" value={v.currency_code || BASE} onChange={(x) => set('currency_code')(x === BASE ? '' : x)} options={[{ value: BASE, label: t('swap.baseCurrency') }, ...(currencies.data ?? []).filter((c) => c.is_active).map((c) => ({ value: c.code, label: c.code }))]} />
        </Field>
      )}
    </FormDialog>
  );
}

/** Rows of settings (with party names when `showParty`), edit and stop. */
export function SettingsTable({ rows, showParty, onEdit, empty }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const manage = can(user, 'bullion', MANAGE);
  const stop = useMutation({
    mutationFn: (s) => api(`/bullion/swap/parties/${s.party_id}/settings/${s.metal}`, { method: 'DELETE' }),
    onSuccess: () => (toast.success(t('swap.settingStopped')), qc.invalidateQueries({ queryKey: ['swap'] })),
  });
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-xs text-muted-foreground">
          <tr>
            {showParty && <th className="px-3 py-2 font-medium">{t('invoices.party')}</th>}
            <th className="px-3 py-2 font-medium">{t('reception.metal')}</th>
            <th className="px-3 py-2 font-medium">{t('swap.basis')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('swap.freeDays')}</th>
            <th className="px-3 py-2 font-medium">{t('swap.session')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('swap.longPct')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('swap.shortPct')}</th>
            <th className="px-3 py-2 font-medium">{t('fixing.currency')}</th>
            <th className="w-20" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((s) => (
            <tr key={s.id} className={s.is_active ? '' : 'text-muted-foreground'}>
              {showParty && <td className="px-3 py-2 font-medium">{s.party?.name}</td>}
              <td className="px-3 py-2">
                {t(`metal.${s.metal}`)}
                {!s.is_active && <Badge variant="outline" className="ml-2">{t('swap.replaced')}</Badge>}
              </td>
              <td className="px-3 py-2">{t(`swap.bases.${s.swap_basis}`)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{s.free_days}</td>
              <td className="px-3 py-2">{s.rate_session.toUpperCase()}</td>
              <td className="px-3 py-2 text-right tabular-nums">{s.long_pct == null ? t('swap.default') : pct(s.long_pct)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{s.short_pct == null ? t('swap.default') : pct(s.short_pct)}</td>
              <td className="px-3 py-2">{s.currency_code ?? '—'}</td>
              <td className="px-1 py-1 text-right whitespace-nowrap">
                {manage && s.is_active && (
                  <>
                    <Button variant="ghost" size="icon-sm" aria-label={t('swap.editSetting', { name: s.party?.name ?? '', metal: t(`metal.${s.metal}`) })} onClick={() => onEdit(s)}>
                      <Pencil />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t('swap.stopSetting', { name: s.party?.name ?? '', metal: t(`metal.${s.metal}`) })} disabled={stop.isPending} onClick={() => stop.mutate(s)}>
                      <Power />
                    </Button>
                  </>
                )}
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={showParty ? 9 : 8} className="px-3 py-6 text-center text-muted-foreground">{empty}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** The Swap tab of a bullion party profile. */
export function PartySwap({ party }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [editing, setEditing] = useState(null); // {current} or {} for new
  const q = useQuery({ queryKey: ['swap', 'party', party.id], queryFn: async () => (await api(`/bullion/swap/parties/${party.id}/settings`)).data });
  const rows = (q.data ?? []).map((s) => ({ ...s, party }));
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('swap.partyText')}</p>
        {can(user, 'bullion', MANAGE) && (
          <Button variant="outline" size="sm" onClick={() => setEditing({})}>
            <Plus /> {t('swap.setUp')}
          </Button>
        )}
      </div>
      <SettingsTable rows={rows} onEdit={(s) => setEditing({ current: s })} empty={q.isPending ? '…' : t('swap.noPartySetting')} />
      {editing && <SettingDialog open onClose={() => setEditing(null)} party={party} current={editing.current} />}
    </section>
  );
}
