import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, SlidersHorizontal, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime, grams, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { AdjustDialog, ReturnDialog } from './dialogs';
import { StockStatus } from './parts';
import { returnable } from './stock';

// Stock piece (Stitch "MOD Gold — Stock piece details"): what it is, where it came from, every
// movement; Adjust (correct / write off) and Return to owner for held stock.

function Item({ label, children }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{children ?? '—'}</dd>
    </div>
  );
}

export default function StockPiece() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const [dialog, setDialog] = useState(null);
  const q = useQuery({ queryKey: ['stock', 'piece', id], queryFn: async () => (await api(`/bullion/stock/${id}`)).data });
  const manage = can(user, 'bullion', 'bullion.stock.manage');
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <p className="text-sm text-destructive">{q.error.message}</p>;
  const s = q.data;
  const busy = s.movements.some((m) => m.status === 'pending');
  const usable = s.status === 'in_stock' && !busy;
  const g = (v) => (v == null ? null : `${grams(v)} g`);
  return (
    <div className="space-y-6">
      <Link to="/bullion/inventory" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t('stock.back')}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{s.stock_code}</h1>
          <StockStatus status={s.status} />
        </div>
        {manage && usable && (
          <div className="flex gap-2">
            {returnable(s) && (
              <Button variant="outline" onClick={() => setDialog('return')}>
                <Undo2 /> {t('stock.returnOne')}
              </Button>
            )}
            <Button onClick={() => setDialog('adjust')}>
              <SlidersHorizontal /> {t('stock.adjust')}
            </Button>
          </div>
        )}
      </div>
      {busy && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">{t('stock.waiting')}</p>}
      <section className="rounded-xl border bg-card p-5 shadow-xs">
        <h2 className="mb-4 font-semibold">{t('stock.details')}</h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Item label={t('stock.metal')}>{t(`stock.metals.${s.metal}`)}</Item>
          <Item label={t('stock.type')}>{t(`stock.types.${s.item_type}`)}</Item>
          <Item label={t('stock.serial')}>{s.serial_no}</Item>
          <Item label={t('stock.office')}>{`${s.location.name} (${s.location.code})`}</Item>
          <Item label={t('stock.gross')}>{g(s.gross_weight_g)}</Item>
          <Item label={t('stock.net')}>{g(s.net_weight_g)}</Item>
          <Item label={t('stock.purity')}>{s.purity_pct != null ? `${s.purity_pct}%` : null}</Item>
          <Item label={t('stock.fine')}>{g(s.fine_weight_g)}</Item>
          <Item label={t('stock.owner')}>
            {s.owner ? (
              <Link className="hover:underline" to={`/bullion/parties/${s.owner.id}`}>
                {s.owner.name}
              </Link>
            ) : (
              t('stock.company')
            )}
          </Item>
          <Item label={t('stock.cost')}>{s.cost_amount != null ? money(s.cost_amount, s.cost_currency_code) : null}</Item>
          <Item label={t('stock.source')}>
            {s.reception && (
              <Link className="hover:underline" to={`/bullion/reception/${s.reception.id}`}>
                {s.reception.reception_no} · {t('stock.piece', { n: s.reception.line_no })}
              </Link>
            )}
          </Item>
          <Item label={t('stock.received')}>{dateTime(s.created_at)}</Item>
        </dl>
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
                    {t(`stock.moves.${m.movement_type}`, { defaultValue: m.movement_type })}
                    {(m.from || m.to) && (
                      <span className="font-normal text-muted-foreground">
                        {' '}
                        · {[m.from, m.to].filter(Boolean).join(' → ')}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">{dateTime(m.moved_at)}</p>
                  {m.remarks && <p className="text-sm">{m.remarks}</p>}
                </div>
                <div className="text-right text-sm">
                  {m.weight_g != null && <p className={cn('tabular-nums', Number(m.weight_g) < 0 && 'text-destructive')}>{grams(m.weight_g)} g</p>}
                  <p className="text-xs text-muted-foreground">{t(`stock.moveStatus.${m.status}`, { defaultValue: m.status })}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      {dialog === 'adjust' && <AdjustDialog stock={s} onClose={() => setDialog(null)} />}
      {dialog === 'return' && <ReturnDialog ids={[s.id]} onClose={() => setDialog(null)} />}
    </div>
  );
}
