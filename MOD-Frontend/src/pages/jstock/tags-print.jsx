import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import JsBarcode from 'jsbarcode';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { TAG_SIZES, todaysPrice } from './rules';

// Jewellery tags on A4 sheets (Stitch "MOD Gold — Print jewellery tags"): dumbbell tags in two
// columns; the left end has the Code 128 barcode and tag number, the right end karat • net g,
// design no and the price on the chosen price date (the office's rate sheet in force that day;
// no price without a rate). Tag size and price date are chosen on screen; always light.

const today = () => new Date().toISOString().slice(0, 10);

function Barcode({ value, height }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) JsBarcode(ref.current, value, { format: 'CODE128', displayValue: false, margin: 0, height, width: 1 });
  }, [value, height]);
  return <svg ref={ref} role="img" aria-label={value} className="h-full max-w-full" />;
}

function Tag({ piece, price, size }) {
  const { w, h } = TAG_SIZES[size];
  const end = w * 0.4;
  const box = { width: `${end}mm`, height: `${h}mm` };
  const small = h <= 10 ? 'text-[6px]' : h >= 15 ? 'text-[8px]' : 'text-[7px]';
  return (
    <div className="flex items-center break-inside-avoid" style={{ width: `${w}mm`, height: `${h}mm` }} aria-label={piece.tag_no}>
      <div className="flex flex-col items-center justify-center gap-[0.5mm] border border-neutral-800 px-[1mm] py-[0.5mm]" style={box}>
        <div style={{ height: `${h * 0.5}mm` }} className="flex w-full justify-center">
          <Barcode value={piece.tag_no} height={30} />
        </div>
        <p className={`${small} leading-none font-semibold`}>{piece.tag_no}</p>
      </div>
      <div className="h-[2mm] flex-1 border-y border-dashed border-neutral-500" />
      <div className={`flex flex-col items-center justify-center border border-neutral-800 px-[1mm] text-center leading-tight ${small}`} style={box}>
        <p>
          {piece.purity_name} • {Number(piece.net_weight_g).toFixed(2)} g
        </p>
        {piece.design_no && <p>{piece.design_no}</p>}
        {price && <p className="font-bold">{money(price.amount, price.currency)}</p>}
      </div>
    </div>
  );
}

export default function TagsPrint() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const ids = (params.get('ids') ?? '').split(',').filter((x) => /^\d+$/.test(x));
  const size = TAG_SIZES[params.get('size')] ? params.get('size') : '70x12';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date') : today();
  const setParam = (k, v) => setParams((p) => (p.set(k, v), p), { replace: true });
  const q = useQuery({ queryKey: ['jstock', 'tags', ids.join(',')], queryFn: async () => (await api(`/jewellery/stock?ids=${ids.join(',')}&page_size=200`)).data, enabled: ids.length > 0 });
  const cats = useQuery({ queryKey: ['jewellery', 'categories', 'all'], queryFn: async () => (await api('/jewellery/categories?page_size=200')).data });
  const pieces = (q.data ?? []).filter((p) => p.tag_no).sort((a, b) => a.tag_no.localeCompare(b.tag_no));
  const offices = [...new Set(pieces.map((p) => p.location.id))];
  const at = `${date}T23:59:59`;
  const sheets = useQueries({ queries: offices.map((id) => ({ queryKey: ['jewellery', 'rates', 'at', id, date], queryFn: async () => (await api(`/jewellery/rates/current?location_id=${id}&at=${encodeURIComponent(new Date(at).toISOString())}`)).data })) });
  const rateOf = new Map(offices.map((id, i) => [id, sheets[i].data]));
  useEffect(() => {
    document.title = t('jstock.tagsTitle');
  }, [t]);
  if (!ids.length) return <p className="p-8 text-muted-foreground">{t('jstock.noTags')}</p>;
  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-destructive">{q.error.message}</p>;
  return (
    <div className="min-h-svh bg-muted/40 py-6 print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <style>{'@page { size: A4; margin: 10mm; }'}</style>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-end justify-between gap-3 px-4 print:hidden">
        <Link to="/jewellery/stock" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {t('jstock.back')}
        </Link>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">{t('jstock.tagSize')}</span>
            <Select value={size} onValueChange={(v) => setParam('size', v)}>
              <SelectTrigger className="w-40" aria-label={t('jstock.tagSize')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(TAG_SIZES).map(([k, s]) => (
                  <SelectItem key={k} value={k}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block text-muted-foreground">{t('jstock.priceDate')}</span>
            <Input type="date" aria-label={t('jstock.priceDate')} className="w-40" value={date} onChange={(e) => e.target.value && setParam('date', e.target.value)} />
          </label>
          <Button onClick={() => window.print()}>
            <Printer /> {t('slip.print')}
          </Button>
        </div>
      </div>
      {pieces.length < ids.length && <p className="mx-auto mb-3 max-w-[210mm] px-4 text-sm text-muted-foreground print:hidden">{t('jstock.someNotTagged', { count: ids.length - pieces.length })}</p>}
      <article className="mx-auto max-w-[210mm] bg-white p-[10mm] text-neutral-900 shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <div className="grid grid-cols-2 justify-items-center gap-x-[8mm] gap-y-[6mm]">
          {pieces.map((p) => (
            <Tag key={p.id} piece={p} size={size} price={todaysPrice(p, rateOf.get(p.location.id), (cats.data ?? []).find((c) => c.id === p.jewellery_category.id))} />
          ))}
        </div>
        <footer className="mt-[10mm] flex justify-between border-t border-neutral-300 pt-2 text-[10px] text-neutral-600">
          <span>{t('jstock.tagsFooter')}</span>
          <span>
            {t('jstock.tagsCount', { count: pieces.length })} · {TAG_SIZES[size].label} · {t('jstock.priceOn', { date })}
          </span>
        </footer>
      </article>
    </div>
  );
}
