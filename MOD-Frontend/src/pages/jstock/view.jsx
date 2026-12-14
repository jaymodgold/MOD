import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Attachments } from '@/components/attachments';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime, grams, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { JAdjustDialog } from './adjust';
import { JStockStatus, Photo } from './parts';
import { tagsUrl, todaysPrice } from './rules';

// Jewellery stock record (Stitch "MOD Gold — Stock piece details", jewellery fields): photo,
// what it is, today's price, cost, movements; pictures (stock managers add or remove them while in
// stock, the first picture is the photo) and Adjust.

function Item({ label, children }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{children ?? '—'}</dd>
    </div>
  );
}

export default function JewelleryPiece() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const [adjusting, setAdjusting] = useState(false);
  const q = useQuery({ queryKey: ['jstock', 'piece', id], queryFn: async () => (await api(`/jewellery/stock/${id}`)).data });
  const s = q.data;
  // the same list the Files section shows, so a new picture shows at once
  const files = useQuery({ queryKey: ['attachments', 'jewellery_stock', Number(id)], queryFn: async () => (await api(`/attachments?table_name=jewellery_stock&record_id=${id}`)).data });
  const rates = useQuery({ queryKey: ['jewellery', 'rates', 'current', s?.location.id], queryFn: async () => (await api(`/jewellery/rates/current?location_id=${s.location.id}`)).data, enabled: !!s });
  const cats = useQuery({ queryKey: ['jewellery', 'categories', 'all'], queryFn: async () => (await api('/jewellery/categories?page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'all'], queryFn: async () => (await api('/locations?status=all')).data });
  const manage = can(user, 'jewellery', 'jewellery.stock.manage');
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <p className="text-sm text-destructive">{q.error.message}</p>;
  const tagged = s.tracking === 'tagged';
  const busy = s.movements.some((m) => m.status === 'pending');
  const usable = s.status === 'in_stock' && !busy;
  const photo = (files.data ?? []).find((f) => f.mime_type?.startsWith('image/'))?.id ?? s.photo_id;
  const cat = (cats.data ?? []).find((c) => c.id === s.jewellery_category.id);
  const price = tagged ? todaysPrice(s, rates.data, cat) : null;
  const office = (lid) => (offices.data ?? []).find((o) => o.id === lid)?.code;
  const g = (v) => (v == null ? null : `${grams(v)} g`);
  const title = tagged ? s.tag_no : `${s.jewellery_category.name} · ${s.purity_name}`;
  return (
    <div className="space-y-6">
      <Link to={`/jewellery/stock${tagged ? '' : '?tab=weight'}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t('jstock.back')}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
          <JStockStatus status={s.status} />
        </div>
        <div className="flex gap-2">
          {tagged && (
            <Button variant="outline" asChild>
              <Link to={tagsUrl([s.id])}>
                <Printer /> {t('jstock.printTag')}
              </Link>
            </Button>
          )}
          {manage && usable && (
            <Button onClick={() => setAdjusting(true)}>
              <SlidersHorizontal /> {t('stock.adjust')}
            </Button>
          )}
        </div>
      </div>
      {busy && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">{t('stock.waiting')}</p>}
      <div className={cn('grid gap-6', tagged && 'lg:grid-cols-[280px_1fr]')}>
        {tagged && (
          <div className="aspect-square overflow-hidden rounded-xl border">
            <Photo id={photo} alt={s.tag_no} />
          </div>
        )}
        <section className="rounded-xl border bg-card p-5 shadow-xs">
          <h2 className="mb-4 font-semibold">{t('stock.details')}</h2>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Item label={t('jstock.category')}>{s.jewellery_category.name}</Item>
            <Item label={t('jstock.metal')}>{t(`jstock.metals.${s.metal}`)}</Item>
            <Item label={t('jstock.karat')}>{`${s.purity_name} (${s.purity_pct}%)`}</Item>
            <Item label={t('jstock.office')}>{`${s.location.name} (${s.location.code})`}</Item>
            {tagged ? <Item label={t('jstock.design')}>{s.design_no}</Item> : <Item label={t('jstock.quantity')}>{s.quantity ?? 0}</Item>}
            <Item label={t('jstock.gross')}>{g(s.gross_weight_g)}</Item>
            <Item label={t('jstock.net')}>{g(s.net_weight_g)}</Item>
            {!tagged && <Item label={t('jstock.reserved')}>{g(s.reserved_weight_g ?? 0)}</Item>}
            <Item label={t('jstock.making')}>
              {s.making_charge_value != null ? `${s.making_charge_value} · ${t(`jstock.makingTypes.${s.making_charge_type}`)}` : cat?.making_charge_value != null ? t('jstock.categoryMaking', { v: cat.making_charge_value, type: t(`jstock.makingTypes.${cat.making_charge_type}`) }) : null}
            </Item>
            <Item label={t('jstock.cost')}>{s.cost_amount != null ? money(s.cost_amount, s.cost_currency_code) : null}</Item>
            {tagged && <Item label={t('jstock.price')}>{price ? money(price.amount, price.currency) : null}</Item>}
            <Item label={t('jstock.added')}>{dateTime(s.created_at)}</Item>
          </dl>
          {s.description && <p className="mt-4 text-sm text-muted-foreground">{s.description}</p>}
        </section>
      </div>
      <section className="rounded-xl border bg-card p-5 shadow-xs" aria-label={t('jstock.pictures')}>
        <h2 className="mb-1 font-semibold">{t('jstock.pictures')}</h2>
        <p className="mb-4 text-xs text-muted-foreground">{t('jstock.picturesHint')}</p>
        <Attachments tableName="jewellery_stock" recordId={s.id} canEdit={manage && s.status === 'in_stock'} />
      </section>
      <section className="rounded-xl border bg-card p-5 shadow-xs" aria-label={t('stock.movements')}>
        <h2 className="mb-4 font-semibold">{t('stock.movements')}</h2>
        {s.movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('stock.noMovements')}</p>
        ) : (
          <ol className="space-y-3">
            {[...s.movements].reverse().map((m) => (
              <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 border-l-2 pl-4">
                <div>
                  <p className="font-medium">
                    {t(`jstock.moves.${m.movement_type}`, { defaultValue: m.movement_type })}
                    {(m.from_location_id || m.to_location_id) && (
                      <span className="font-normal text-muted-foreground"> · {[office(m.from_location_id), office(m.to_location_id)].filter(Boolean).join(' → ')}</span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">{dateTime(m.moved_at)}</p>
                  {m.remarks && <p className="text-sm">{m.remarks}</p>}
                </div>
                <div className="text-right text-sm">
                  {m.weight_g != null && <p className={cn('tabular-nums', Number(m.weight_g) < 0 && 'text-destructive')}>{grams(m.weight_g)} g</p>}
                  {m.quantity != null && <p className="text-xs text-muted-foreground">{t('jstock.pieces', { count: m.quantity })}</p>}
                  <p className="text-xs text-muted-foreground">{t(`stock.moveStatus.${m.status}`, { defaultValue: m.status })}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      {adjusting && <JAdjustDialog stock={s} onClose={() => setAdjusting(false)} />}
    </div>
  );
}
