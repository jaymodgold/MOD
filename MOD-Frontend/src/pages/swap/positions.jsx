import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Settings2, TrendingDown, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FilterSelect } from '@/components/filters';
import { Tone } from '@/components/tone';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { FilterBar, SearchBox } from '../setup/common';
import { SettingDialog } from './settings';

// Positions tab (Stitch "Swap positions"): each net-position party's balance today across all
// offices (long = we bought unfixed, short = we sold), with swap approved and waiting so far.
// Invoice-basis swap is charged per invoice and shows on each invoice.

export default function Positions() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [editing, setEditing] = useState(null);
  const [f, setF] = useState({ search: '', metal: '', side: '' });
  const q = useQuery({ queryKey: ['swap', 'positions'], queryFn: async () => (await api('/bullion/swap/positions')).data });
  const settings = useQuery({ queryKey: ['swap', 'settings'], queryFn: async () => (await api('/bullion/swap/settings')).data, enabled: !!editing });
  const rows = q.data ?? [];
  const shown = rows.filter((r) => (!f.metal || r.metal === f.metal) && (!f.side || r.position === f.side) && (!f.search || r.party.name.toLowerCase().includes(f.search.trim().toLowerCase())));
  const tile = (metal, side) => {
    const mine = rows.filter((r) => r.metal === metal && r.position === side);
    return { g: mine.reduce((a, r) => a + Math.abs(Number(r.net_grams)), 0), n: mine.length };
  };
  const current = editing && settings.data?.find((s) => s.party.id === editing.party.id && s.metal === editing.metal);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {['gold', 'silver'].flatMap((m) =>
          ['long', 'short'].map((side) => {
            const x = tile(m, side);
            const Icon = side === 'long' ? TrendingUp : TrendingDown;
            return (
              <div key={`${m}${side}`} className="rounded-lg border bg-card p-5 shadow-sm">
                <p className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                  {t(`swap.tile.${side}`, { metal: t(`metal.${m}`) })} <Icon className="size-4" />
                </p>
                <p className="mt-2 text-2xl font-semibold tabular-nums">{grams(x.g)} g</p>
                <p className="mt-1 text-xs text-muted-foreground">{t('swap.parties', { count: x.n })}</p>
              </div>
            );
          }),
        )}
      </div>
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={f.search} onChange={(v) => setF((o) => ({ ...o, search: v }))} placeholder={t('swap.searchParty')} />
        <FilterSelect label={t('reception.metal')} value={f.metal} onChange={(v) => setF((o) => ({ ...o, metal: v }))} options={['gold', 'silver'].map((m) => [m, t(`metal.${m}`)])} />
        <FilterSelect label={t('swap.side')} value={f.side} onChange={(v) => setF((o) => ({ ...o, side: v }))} options={['long', 'short'].map((s) => [s, t(`swap.sides.${s}`)])} />
        <span className="text-xs text-muted-foreground sm:ml-auto">{t('swap.showing', { n: shown.length })}</span>
      </FilterBar>
      <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t('invoices.party')}</th>
              <th className="px-3 py-2 font-medium">{t('reception.metal')}</th>
              <th className="px-3 py-2 font-medium">{t('swap.side')}</th>
              <th className="px-3 py-2 text-right font-medium">{t('swap.netG')}</th>
              <th className="px-3 py-2 text-right font-medium">{t('swap.approvedSoFar')}</th>
              <th className="px-3 py-2 text-right font-medium">{t('swap.waitingSoFar')}</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((r) => (
              <tr key={`${r.party.id}-${r.metal}`}>
                <td className="px-3 py-2 font-medium">{r.party.name}</td>
                <td className="px-3 py-2">{t(`metal.${r.metal}`)}</td>
                <td className="px-3 py-2">
                  <Tone tone={r.position === 'short' ? 'amber' : 'blue'}>{t(`swap.sides.${r.position}`)}</Tone>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{grams(Math.abs(Number(r.net_grams)))} g</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(r.approved_swap_amount, r.currency_code ?? '')}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(r.pending_swap_amount, r.currency_code ?? '')}</td>
                <td className="px-1 py-1 text-right">
                  {can(user, 'bullion', 'bullion.swap.manage') && (
                    <Button variant="ghost" size="icon-sm" aria-label={t('swap.settingsFor', { name: r.party.name })} onClick={() => setEditing(r)}>
                      <Settings2 />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">{q.isPending ? '…' : t('swap.noPositions')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t('swap.positionsNote')}</p>
      {editing && (settings.data || settings.isError) && <SettingDialog open onClose={() => setEditing(null)} party={editing.party} current={current} />}
    </div>
  );
}
