import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { karatOf } from './lines';

// Stock picker for a sale (B3.3): company stock of the office and metal, in stock and counted,
// with search, tick-all and a running total.

export function StockPicker({ open, onClose, onAdd, query, taken }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [ticked, setTicked] = useState([]);
  const q = useQuery({
    queryKey: ['invoices', 'open-stock', query],
    queryFn: async () => (await api(`/bullion/invoices/open-stock?${new URLSearchParams(query)}`)).data,
    enabled: open,
  });
  const term = search.toLowerCase();
  const rows = (q.data ?? []).filter((s) => !taken.includes(s.id) && (!term || s.stock_code.toLowerCase().includes(term) || (s.serial_no ?? '').toLowerCase().includes(term)));
  const picked = rows.filter((s) => ticked.includes(s.id));
  const fine = picked.reduce((a, s) => a + Number(s.fine_weight_g ?? 0), 0);
  const net = picked.reduce((a, s) => a + Number(s.net_weight_g ?? 0), 0);
  const allOn = rows.length > 0 && rows.every((s) => ticked.includes(s.id));
  const close = () => (setTicked([]), setSearch(''), onClose());

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[90svh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b p-5">
          <DialogTitle className="text-xl">{t('invoices.pickStock')}</DialogTitle>
          <DialogDescription>{t('invoices.pickStockHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <Input aria-label={t('invoices.searchStock')} placeholder={t('invoices.searchStock')} value={search} onChange={(e) => setSearch(e.target.value)} />
          {q.isPending ? (
            <Skeleton className="h-32" />
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('invoices.noOpenStock')}</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-2">
                      <Checkbox aria-label={t('invoices.tickAllStock')} checked={allOn} onCheckedChange={(on) => setTicked(on === true ? rows.map((s) => s.id) : [])} />
                    </th>
                    <th className="px-3 py-2 font-medium">{t('invoices.stockCode')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('invoices.netG')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('bars.karat')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('bars.pure')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2">
                        <Checkbox aria-label={t('invoices.tickStock', { code: s.stock_code })} checked={ticked.includes(s.id)} onCheckedChange={(on) => setTicked(on === true ? [...ticked, s.id] : ticked.filter((x) => x !== s.id))} />
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{s.stock_code}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{t(`reception.itemType.${s.item_type}`)}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{grams(s.net_weight_g)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{s.purity_pct == null ? '—' : `${karatOf(s.purity_pct)} K`}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{grams(s.fine_weight_g)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center justify-end gap-2 border-t p-4">
          <p className="mr-auto text-sm text-muted-foreground tabular-nums">{t('invoices.stockTotal', { count: picked.length, weight: grams(net), fine: grams(fine) })}</p>
          <Button type="button" variant="outline" onClick={close}>
            {t('setup.cancel')}
          </Button>
          <Button type="button" disabled={!picked.length} onClick={() => (onAdd(picked), close())}>
            {t('invoices.addStockN', { count: picked.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
