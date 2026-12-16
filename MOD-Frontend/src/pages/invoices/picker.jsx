import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { barFine, karatOf } from './lines';

// Bar picker (B3.2), as in the ledger: the supplier's open bars grouped by reception, collapsed at
// first, with tick-all per reception, a search and a running total.

export function BarPicker({ open, onClose, onAdd, query, taken }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [openIds, setOpenIds] = useState([]);
  const [ticked, setTicked] = useState([]);
  const q = useQuery({
    queryKey: ['invoices', 'open-bars', query],
    queryFn: async () => (await api(`/bullion/invoices/open-bars?${new URLSearchParams(query)}`)).data,
    enabled: open,
  });
  const groups = (q.data ?? [])
    .map((g) => ({ ...g, bars: g.bars.filter((b) => !taken.includes(b.id)) }))
    .filter((g) => g.bars.length && (!search || g.reception_no.toLowerCase().includes(search.toLowerCase())));
  const all = groups.flatMap((g) => g.bars.map((b) => ({ bar: b, reception: g })));
  const picked = all.filter((x) => ticked.includes(x.bar.id));
  const total = picked.reduce((a, x) => a + (barFine(x.bar, 'declared') ?? 0), 0);
  const weight = picked.reduce((a, x) => a + Number(x.bar.declared_gross_weight_g ?? 0), 0);
  const toggle = (ids, on) => setTicked(on ? [...new Set([...ticked, ...ids])] : ticked.filter((x) => !ids.includes(x)));
  const close = () => (setTicked([]), setSearch(''), onClose());

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[90svh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b p-5">
          <DialogTitle className="text-xl">{t('invoices.pickBars')}</DialogTitle>
          <DialogDescription>{t('invoices.pickBarsHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <Input aria-label={t('invoices.searchReception')} placeholder={t('invoices.searchReception')} value={search} onChange={(e) => setSearch(e.target.value)} />
          {q.isPending ? (
            <Skeleton className="h-32" />
          ) : groups.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('invoices.noOpenBars')}</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {groups.map((g) => {
                const ids = g.bars.map((b) => b.id);
                const n = ids.filter((id) => ticked.includes(id)).length;
                const expanded = openIds.includes(g.id);
                return (
                  <li key={g.id}>
                    <div className="flex items-center gap-3 p-3">
                      <Checkbox
                        aria-label={t('invoices.tickReception', { no: g.reception_no })}
                        checked={n === ids.length ? true : n ? 'indeterminate' : false}
                        onCheckedChange={(on) => toggle(ids, on === true)}
                      />
                      <button type="button" className="flex flex-1 items-center gap-1 text-left" onClick={() => setOpenIds(expanded ? openIds.filter((x) => x !== g.id) : [...openIds, g.id])} aria-expanded={expanded}>
                        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                        <span className="font-medium">{g.reception_no}</span>
                        <span className="text-sm text-muted-foreground">· {t('bars.total', { count: g.bars.length })}</span>
                      </button>
                      {n > 0 && <span className="text-xs text-muted-foreground">{t('invoices.nTicked', { count: n })}</span>}
                    </div>
                    {expanded && (
                      <ul className="border-t bg-muted/20">
                        {g.bars.map((b) => (
                          <li key={b.id} className="flex items-center gap-3 px-3 py-2 pl-10 text-sm">
                            <Checkbox aria-label={t('invoices.tickBar', { no: g.reception_no, n: b.line_no })} checked={ticked.includes(b.id)} onCheckedChange={(on) => toggle([b.id], on === true)} />
                            <span className="w-20">{t('bars.ref', { n: b.line_no })}</span>
                            <span className="flex-1 text-right tabular-nums">{grams(b.declared_gross_weight_g)} g</span>
                            <span className="w-32 text-right tabular-nums">
                              {b.declared_karat == null ? '—' : `${Number(b.declared_karat)} K`}
                              {b.lab && ` → ${karatOf(b.lab.purity_pct)} K`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center justify-end gap-2 border-t p-4">
          <p className="mr-auto text-sm text-muted-foreground tabular-nums">{t('invoices.runningTotal', { count: picked.length, weight: grams(weight), fine: grams(total) })}</p>
          <Button type="button" variant="outline" onClick={close}>
            {t('setup.cancel')}
          </Button>
          <Button type="button" disabled={!picked.length} onClick={() => (onAdd(picked), close())}>
            {t('invoices.addN', { count: picked.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
