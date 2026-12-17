import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { useOffice } from '@/layout/use-office';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { count, grams, longDate, money } from '@/lib/format';
import { ApprovalsPanel, DuePanel, Empty, Panel, Stat, StockPanel } from './blocks';

// Dashboards from the Stitch designs ("MOD Gold — Bullion / Jewellery Dashboard").
// Data: GET /api/dashboard/overview. A block the role may not see comes back null and is hidden.

const lines = (rows, field = 'amount') =>
  (rows ?? []).filter((r) => Number(r[field] ?? 0) !== 0).map((r) => ({ key: r.currency, text: money(r[field], r.currency) }));

/** Today's figures per currency, added across offices (display only). */
function todayTotals(today, block, field) {
  const by = {};
  for (const o of today ?? []) {
    for (const [ccy, figs] of Object.entries(o.currencies)) {
      if (figs[block]) by[ccy] = (by[ccy] ?? 0) + Number(figs[block][field] ?? 0);
    }
  }
  return Object.entries(by).map(([currency, amount]) => ({ currency, amount }));
}

/** Bullion rate card (Stitch): metal dot, name, "XAU / g", session chip; Buy and Sell side by side. */
function MetalRateCard({ metal, rate }) {
  const { t } = useTranslation();
  const cur = rate?.currency_code ?? '';
  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-5 text-card-foreground shadow-sm">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className={metal === 'gold' ? 'size-2.5 rounded-full bg-brand-foreground' : 'size-2.5 rounded-full bg-outline'} />
          <h3 className="font-semibold">{t(`metals.${metal}`)}</h3>
          <span className="text-[11px] font-medium text-muted-foreground">{metal === 'gold' ? 'XAU / g' : 'XAG / g'}</span>
        </div>
        {rate && <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{rate.rate_session.toUpperCase()}</span>}
      </div>
      <div className="grid grid-cols-2 gap-4 border-t pt-2">
        {[
          ['buy', rate?.buy_per_gram],
          ['sell', rate?.sell_per_gram],
        ].map(([k, v]) => (
          <div key={k} className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{cur ? t(`dashboard.${k}In`, { currency: cur }) : t(`dashboard.${k}`)}</span>
            <span className="text-right text-xl font-semibold tabular-nums">{v == null ? '—' : money(v)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function BullionRates({ rates }) {
  const { t } = useTranslation();
  if (!rates?.gold && !rates?.silver) return <Empty>{t('dashboard.noRates')}</Empty>;
  return (
    <>
      {rates.missing?.length > 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-warning">
          <AlertTriangle className="size-4 shrink-0" />
          {t('dashboard.missingRates', {
            list: rates.missing.map((m) => `${t(`metals.${m.metal}`)} ${m.rate_session.toUpperCase()}`).join(', '),
          })}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {['gold', 'silver'].map((metal) => (
          <MetalRateCard key={metal} metal={metal} rate={rates[metal]?.latest} />
        ))}
      </div>
    </>
  );
}

/** Jewellery rate card (Stitch): "22K Gold", "XOF / g", Sell, then Old gold buy under a line. */
function JewelleryRates({ rates }) {
  const { t } = useTranslation();
  if (!rates?.data?.length) return <Empty>{t('dashboard.noRates')}</Empty>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {rates.data.map((r) => (
        <div key={`${r.metal}-${r.purity_name}`} className="flex flex-col gap-2 rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{`${r.purity_name} ${t(`metals.${r.metal}`)}`}</span>
            <span className="text-[11px] font-medium text-muted-foreground">{`${r.currency_code} / g`}</span>
          </div>
          <div className="flex items-baseline justify-between pt-1">
            <span className="text-xs text-muted-foreground">{t('dashboard.sell')}</span>
            <span className="text-lg font-semibold tabular-nums">{r.sell_rate_per_g == null ? '—' : money(r.sell_rate_per_g)}</span>
          </div>
          <div className="flex items-baseline justify-between border-t pt-1.5">
            <span className="text-xs whitespace-nowrap text-muted-foreground">{t('dashboard.oldGoldBuy')}</span>
            <span className="text-sm font-medium text-muted-foreground tabular-nums">{r.old_gold_buy_rate_per_g == null ? '—' : money(r.old_gold_buy_rate_per_g)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function Bullion({ d }) {
  const { t } = useTranslation();
  const unfixed = Object.entries(d.unfixed ?? {})
    .filter(([, v]) => Number(v.net_g) !== 0)
    .map(([metal, v]) => {
      const net = Number(v.net_g);
      return { key: metal, text: `${grams(Math.abs(net))} g ${t(net > 0 ? 'dashboard.long' : 'dashboard.short')}` };
    });
  return (
    <>
      {d.rates !== null && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">{t('dashboard.metalRates')}</h2>
          <BullionRates rates={d.rates} />
        </section>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {d.unfixed !== null && <Stat label={t('dashboard.unfixed')} lines={unfixed} />}
        {d.payments_due !== null && <Stat label={t('dashboard.paymentsDue')} lines={lines(d.payments_due, 'to_receive')} sub={lines(d.payments_due, 'to_pay').length ? `${t('dashboard.toPay')}: ${lines(d.payments_due, 'to_pay').map((l) => l.text).join(' · ')}` : null} />}
        {d.cash !== null && <Stat label={t('dashboard.cash')} lines={lines(d.cash)} />}
        {d.approvals !== null && <Stat label={t('dashboard.pending')} lines={[{ key: 'n', text: count(d.approvals.total) }]} />}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-12">
        {d.approvals !== null && <ApprovalsPanel module="bullion" approvals={d.approvals} className="lg:col-span-7" />}
        {d.stock !== null && (
          <StockPanel
            className="lg:col-span-5"
            rows={d.stock}
            columns={[
              { key: 'gold_g', label: t('dashboard.goldG'), format: (v) => grams(v) },
              { key: 'silver_g', label: t('dashboard.silverG'), format: (v) => grams(v) },
            ]}
          />
        )}
      </div>
    </>
  );
}

function Jewellery({ d }) {
  const { t } = useTranslation();
  return (
    <>
      {d.rates !== null && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">{t('dashboard.ratesPerGram')}</h2>
          <JewelleryRates rates={d.rates} />
        </section>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat large label={t('dashboard.todaySales')} lines={lines(todayTotals(d.today, 'sales', 'amount'))} />
        {d.payments_due !== null && <Stat large label={t('dashboard.paymentsDue')} lines={lines(d.payments_due, 'to_receive')} />}
        {d.cash !== null && <Stat large label={t('dashboard.cash')} lines={lines(d.cash)} />}
        {d.approvals !== null && <Stat large label={t('dashboard.pending')} lines={[{ key: 'n', text: count(d.approvals.total) }]} />}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-12">
        {d.approvals !== null && <ApprovalsPanel module="jewellery" approvals={d.approvals} className="lg:col-span-7" />}
        {d.stock !== null && (
          <StockPanel
            className="lg:col-span-5"
            rows={d.stock}
            sub={t('dashboard.live')}
            columns={[
              { key: 'tagged', label: t('dashboard.taggedPieces'), format: (v) => count(v) },
              { key: 'net_g', label: t('dashboard.weightG'), format: (v) => grams(v, 2) },
            ]}
          />
        )}
      </div>
      {d.due !== null && <DuePanel rows={d.due} today={d.date} />}
    </>
  );
}

function Loading() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-36 rounded-lg" />
        <Skeleton className="h-36 rounded-lg" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-28 rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-lg" />
    </div>
  );
}

export default function Dashboard() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const { officeId } = useOffice();
  const q = useQuery({
    queryKey: ['dashboard', module, officeId],
    queryFn: async ({ signal }) =>
      (await api(`/dashboard/overview?module=${module}${officeId ? `&location_id=${officeId}` : ''}`, { signal })).data,
    refetchInterval: 60_000,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('nav.dashboard')}</h1>
        <div className="flex items-center gap-3">
          {q.data && module === 'bullion' && <span className="hidden text-sm text-muted-foreground sm:inline">{longDate(`${q.data.date}T12:00:00`)}</span>}
          {module === 'jewellery' && can(user, 'jewellery', 'jewellery.sale.manage') && (
            <Button asChild>
              <Link to="/jewellery/sales">
                <Plus /> {t('dashboard.newSale')}
              </Link>
            </Button>
          )}
        </div>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <Panel title={t('dashboard.error')}>
          <div className="flex justify-center p-6">
            <Button variant="outline" onClick={() => q.refetch()}>
              {t('dashboard.retry')}
            </Button>
          </div>
        </Panel>
      ) : module === 'bullion' ? (
        <Bullion d={q.data} />
      ) : (
        <Jewellery d={q.data} />
      )}
    </div>
  );
}
