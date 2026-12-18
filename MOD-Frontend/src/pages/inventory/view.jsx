import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, ChevronRight, CircleDot, ClipboardCheck, Flame, SlidersHorizontal, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime, grams, money, pptText } from '@/lib/format';
import { cn } from '@/lib/utils';
import Inventory from './index';
import { AdjustDialog, ReturnDialog } from './dialogs';
import { StockStatus } from './parts';
import { returnable } from './stock';

// Stock piece (Stitch "MOD Gold — Stock piece details"): a 560px panel over the Inventory list with the
// core specifications, linked documents and movement history; Adjust and Return to owner for held stock.

const MOVE_ICON = { opening: ClipboardCheck, in: ClipboardCheck, transfer: ArrowLeftRight, adjust: SlidersHorizontal, process_in: Flame, process_out: Flame, return_out: Undo2 };

function Spec({ label, children, shaded, className }) {
  return (
    <div className={cn('border-b border-r px-3.5 py-2.5 even:border-r-0 [&:nth-last-child(-n+2)]:border-b-0', shaded && 'bg-muted/50', className)}>
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className={cn('mt-0.5 text-sm tabular-nums', shaded ? 'font-semibold' : 'font-medium')}>{children ?? '—'}</dd>
    </div>
  );
}

export default function StockPiece() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [dialog, setDialog] = useState(null);
  const q = useQuery({ queryKey: ['stock', 'piece', id], queryFn: async () => (await api(`/bullion/stock/${id}`)).data });
  const manage = can(user, 'bullion', 'bullion.stock.manage');
  const close = () => navigate('/bullion/inventory');
  const s = q.data;
  const busy = !!s && s.movements.some((m) => m.status === 'pending');
  const usable = !!s && s.status === 'in_stock' && !busy;
  const g = (v) => (v == null ? null : `${grams(v)} g`);
  return (
    <>
      <Inventory />
      <Sheet open onOpenChange={(o) => !o && close()}>
        <SheetContent className="flex w-full flex-col gap-0 sm:max-w-[560px]">
          <SheetHeader className="flex-row items-center gap-3 border-b px-6 py-4 pr-14">
            <SheetTitle className="text-xl tracking-tight">{s?.stock_code ?? t('stock.title')}</SheetTitle>
            {s && <StockStatus status={s.status} />}
            <SheetDescription className="sr-only">{t('stock.details')}</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {q.isPending && <Skeleton className="h-64" />}
            {q.isError && <p className="text-sm text-destructive">{q.error.message}</p>}
            {s && (
              <>
                {busy && <p className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm">{t('stock.waiting')}</p>}
                <section>
                  <h3 className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('stock.details')}</h3>
                  <dl className="grid grid-cols-2 overflow-hidden rounded-lg border">
                    <Spec label={t('stock.metal')}>{t(`stock.metals.${s.metal}`)}</Spec>
                    <Spec label={t('stock.type')}>{t(`stock.types.${s.item_type}`)}</Spec>
                    <Spec label={t('stock.serial')}>{s.serial_no}</Spec>
                    <Spec label={t('stock.received')}>{dateTime(s.created_at)}</Spec>
                    <Spec label={t('stock.office')}>{`${s.location.name} (${s.location.code})`}</Spec>
                    <Spec label={t('stock.owner')}>
                      {s.owner ? (
                        <Link className="hover:underline" to={`/bullion/parties/${s.owner.id}`}>
                          {s.owner.name}
                        </Link>
                      ) : (
                        t('stock.company')
                      )}
                    </Spec>
                    <Spec shaded label={t('stock.gross')}>{g(s.gross_weight_g)}</Spec>
                    <Spec shaded label={t('stock.net')}>{g(s.net_weight_g)}</Spec>
                    <Spec shaded label={t('stock.purity')}>{s.purity_pct != null ? `${pptText(s.purity_pct)} ‰` : null}</Spec>
                    <Spec shaded label={t('stock.fine')}>{g(s.fine_weight_g)}</Spec>
                    <div className="col-span-2 flex items-center justify-between px-3.5 py-2.5">
                      <dt className="text-[11px] font-medium text-muted-foreground">{t('stock.cost')}</dt>
                      <dd className="text-base font-semibold tabular-nums">{s.cost_amount != null ? money(s.cost_amount, s.cost_currency_code) : '—'}</dd>
                    </div>
                  </dl>
                </section>
                {s.reception && (
                  <section>
                    <h3 className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">{t('stock.linked')}</h3>
                    <div className="overflow-hidden rounded-lg border">
                      <Link to={`/bullion/reception/${s.reception.id}`} className="flex items-center justify-between px-3.5 py-3 hover:bg-muted/60">
                        <span>
                          <span className="block text-[11px] font-medium text-muted-foreground">{t('stock.source')}</span>
                          <span className="text-sm font-medium">
                            {s.reception.reception_no} · {t('stock.piece', { n: s.reception.line_no })}
                          </span>
                        </span>
                        <ChevronRight className="size-4 text-muted-foreground" />
                      </Link>
                    </div>
                  </section>
                )}
                <section aria-label={t('stock.movements')}>
                  <h3 className="mb-4 text-base font-semibold">{t('stock.movements')}</h3>
                  {s.movements.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('stock.noMovements')}</p>
                  ) : (
                    <ol className="relative space-y-5 pl-6 before:absolute before:bottom-2 before:left-[9px] before:top-2 before:w-px before:bg-border">
                      {[...s.movements].reverse().map((m) => {
                        const Icon = MOVE_ICON[m.movement_type] ?? CircleDot;
                        return (
                          <li key={m.id} className="relative">
                            <span className="absolute -left-6 top-0.5 flex size-5 items-center justify-center rounded-full border bg-card">
                              <Icon className="size-3" />
                            </span>
                            <p className="text-sm font-medium">
                              {t(`stock.moves.${m.movement_type}`, { defaultValue: m.movement_type })}
                              {m.weight_g != null && (
                                <span className={cn('ml-2 font-normal tabular-nums', Number(m.weight_g) < 0 && 'text-destructive')}>{grams(m.weight_g)} g</span>
                              )}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {[dateTime(m.moved_at), [m.from, m.to].filter(Boolean).join(' → '), t(`stock.moveStatus.${m.status}`, { defaultValue: m.status })]
                                .filter(Boolean)
                                .join(' • ')}
                            </p>
                            {m.remarks && <p className="text-sm">{m.remarks}</p>}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </section>
              </>
            )}
          </div>
          {s && manage && usable && (
            <SheetFooter className="flex-row items-center justify-between gap-3 border-t px-6 py-4">
              <Button variant="outline" onClick={() => setDialog('adjust')}>
                <SlidersHorizontal /> {t('stock.adjust')}
              </Button>
              {returnable(s) && (
                <Button onClick={() => setDialog('return')}>
                  <Undo2 /> {t('stock.returnOne')}
                </Button>
              )}
            </SheetFooter>
          )}
        </SheetContent>
      </Sheet>
      {s && dialog === 'adjust' && <AdjustDialog stock={s} onClose={() => setDialog(null)} />}
      {s && dialog === 'return' && <ReturnDialog ids={[s.id]} onClose={() => setDialog(null)} />}
    </>
  );
}
