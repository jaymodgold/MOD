import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tone } from '@/components/tone';
import { api } from '@/lib/api';
import { dateTime, grams, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { apiQuery, previousPeriod } from './defs';

// Views of the reports that are not a plain table: profit and losses, daily closing, audit log.
// `paper` = print colours.

const LINES = ['trading', 'fees', 'swap', 'commission', 'refining_fees', 'weight_loss'];
const box = (paper) => (paper ? 'border border-paper-line rounded' : 'overflow-hidden rounded-lg border bg-card shadow-sm');
const th = (paper) => (paper ? 'py-2 pr-2 font-semibold' : 'px-4 py-3 font-medium');
const td = (paper) => (paper ? 'py-1.5 pr-2' : 'px-4 py-2.5');
const head = (paper) => (paper ? 'border-b border-paper-line text-left' : 'bg-muted text-left text-xs text-muted-foreground');

function Amount({ v, c }) {
  return <span className={cn('tabular-nums', Number(v) < 0 && 'text-destructive')}>{money(v ?? 0, c)}</span>;
}

// ---------------------------------------------------------------------------------------------
// Profit and losses: per currency, this period vs the one before, then months.

export function ProfitLossView({ def, v, data, paper }) {
  const { t } = useTranslation();
  const prev = previousPeriod(v.from, v.to);
  const pq = apiQuery(def, { ...v, ...prev });
  const before = useQuery({ queryKey: ['reports', def.key, pq], queryFn: async () => (await api(`/bullion/reports/${def.api}?${pq}`)).data });
  const currencies = data?.currencies ?? [];
  if (!currencies.length) return <p className="rounded-lg border bg-card px-5 py-10 text-center text-sm text-muted-foreground">{t('reports.empty')}</p>;
  return currencies.map((c) => {
    const p = before.data?.currencies?.find((x) => x.currency === c.currency)?.lines ?? {};
    return (
      <section key={c.currency} className="space-y-4" aria-label={`${t('reports.names.profit-loss')} ${c.currency}`}>
        <h2 className="font-semibold">
          {t('reports.pl.statement')} <span className="font-normal text-muted-foreground">· {c.currency}</span>
        </h2>
        <div className={box(paper)}>
          <table className="w-full text-sm">
            <thead className={head(paper)}>
              <tr>
                <th className={th(paper)}>{t('reports.pl.line')}</th>
                <th className={cn(th(paper), 'text-right')}>{t('reports.pl.current')} ({c.currency})</th>
                <th className={cn(th(paper), 'text-right')}>{t('reports.pl.previous')} ({c.currency})</th>
                <th className={cn(th(paper), 'text-right')}>{t('reports.pl.change')}</th>
              </tr>
            </thead>
            <tbody className={paper ? '' : 'divide-y'}>
              {[...LINES, 'net'].map((k) => {
                const now = Number(c.lines[k] ?? 0);
                const was = Number(p[k] ?? 0);
                const pct = was ? Math.round(((now - was) / Math.abs(was)) * 1000) / 10 : null;
                return (
                  <tr key={k} className={cn(k === 'net' && 'font-semibold', paper && 'border-b border-paper-line')}>
                    <td className={td(paper)}>{t(`reports.pl.lines.${k}`)}</td>
                    <td className={cn(td(paper), 'text-right')}>
                      <Amount v={now} c={c.currency} />
                    </td>
                    <td className={cn(td(paper), 'text-right')}>
                      <Amount v={was} c={c.currency} />
                    </td>
                    <td className={cn(td(paper), 'text-right tabular-nums')}>
                      <Amount v={now - was} c={c.currency} />
                      {pct != null && <span className="ml-2 text-xs text-muted-foreground">{`${pct > 0 ? '+' : ''}${pct}%`}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {c.unvalued.invoices > 0 && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <AlertTriangle className="size-4 text-warning" /> {t('reports.pl.unvalued', { count: c.unvalued.invoices, fine: grams(c.unvalued.fine_g) })}
          </p>
        )}
        <h3 className="font-semibold">{t('reports.pl.monthly')}</h3>
        <div className={box(paper)}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className={head(paper)}>
                <tr>
                  <th className={th(paper)}>{t('reports.pl.month')}</th>
                  {[...LINES, 'net'].map((k) => (
                    <th key={k} className={cn(th(paper), 'text-right')}>
                      {t(`reports.pl.short.${k}`, { defaultValue: t(`reports.pl.lines.${k}`) })}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={paper ? '' : 'divide-y'}>
                {c.months.map((m) => (
                  <tr key={m.month} className={paper ? 'border-b border-paper-line' : ''}>
                    <td className={td(paper)}>{m.month}</td>
                    {[...LINES, 'net'].map((k) => (
                      <td key={k} className={cn(td(paper), 'text-right', k === 'net' && 'font-semibold')}>
                        <Amount v={m[k]} c={c.currency} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Daily closing: cash and bank, invoices, metal, waiting approvals.

function Block({ title, paper, children }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="font-semibold">{title}</h2>
      <div className={box(paper)}>
        <div className="overflow-x-auto">{children}</div>
      </div>
    </section>
  );
}

export function ClosingView({ data, paper }) {
  const { t } = useTranslation();
  if (!data) return null;
  const v = (x) => t(`reports.values.${x}`, { defaultValue: x });
  return (
    <div className="space-y-6">
      {data.waiting_approvals > 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning-soft/50 px-4 py-3 text-sm text-warning">
          <AlertTriangle className="size-4 text-warning" /> {t('reports.closing.waiting', { count: data.waiting_approvals })}
        </p>
      )}
      <Block title={t('reports.closing.cash')} paper={paper}>
        <table className="w-full text-sm">
          <thead className={head(paper)}>
            <tr>
              {['account', 'opening', 'money_in', 'money_out', 'closing'].map((k, i) => (
                <th key={k} className={cn(th(paper), i && 'text-right')}>
                  {t(`reports.col.${k}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={paper ? '' : 'divide-y'}>
            {data.cash.map((c) => (
              <tr key={c.account_id} className={paper ? 'border-b border-paper-line' : ''}>
                <td className={td(paper)}>
                  {c.account} <span className="text-muted-foreground">· {v(c.account_type)}</span>
                </td>
                {['opening', 'money_in', 'money_out', 'closing'].map((k) => (
                  <td key={k} className={cn(td(paper), 'text-right')}>
                    <Amount v={c[k]} c={c.currency} />
                  </td>
                ))}
              </tr>
            ))}
            {!data.cash.length && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                  {t('reports.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Block>
      <Block title={t('reports.closing.invoices')} paper={paper}>
        <table className="w-full text-sm">
          <thead className={head(paper)}>
            <tr>
              {['invoice_type', 'invoices', 'fine_g', 'amount', 'paid'].map((k, i) => (
                <th key={k} className={cn(th(paper), i && 'text-right')}>
                  {t(`reports.col.${k}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={paper ? '' : 'divide-y'}>
            {data.invoices.map((i) => (
              <tr key={`${i.invoice_type}-${i.currency}`} className={paper ? 'border-b border-paper-line' : ''}>
                <td className={td(paper)}>
                  {v(i.invoice_type)} · {i.currency}
                </td>
                <td className={cn(td(paper), 'text-right tabular-nums')}>
                  {i.invoices}
                  {i.provisional > 0 && <span className="ml-1 text-xs text-muted-foreground">({t('reports.closing.provisional', { count: i.provisional })})</span>}
                </td>
                <td className={cn(td(paper), 'text-right tabular-nums')}>{grams(i.fine_g)}</td>
                <td className={cn(td(paper), 'text-right')}>
                  <Amount v={i.amount} c={i.currency} />
                </td>
                <td className={cn(td(paper), 'text-right')}>
                  <Amount v={i.paid} c={i.currency} />
                </td>
              </tr>
            ))}
            {!data.invoices.length && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                  {t('reports.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Block>
      <Block title={t('reports.closing.metal')} paper={paper}>
        <table className="w-full text-sm">
          <thead className={head(paper)}>
            <tr>
              {['metal', 'in_g', 'out_g', 'adjust_g', 'pieces_now', 'fine_now_g'].map((k, i) => (
                <th key={k} className={cn(th(paper), i && 'text-right')}>
                  {t(`reports.closing.${k === 'metal' ? 'metal_' : k}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={paper ? '' : 'divide-y'}>
            {data.metals.map((m) => (
              <tr key={m.metal} className={paper ? 'border-b border-paper-line' : ''}>
                <td className={td(paper)}>{v(m.metal)}</td>
                {['in_g', 'out_g', 'adjust_g'].map((k) => (
                  <td key={k} className={cn(td(paper), 'text-right tabular-nums', Number(m[k]) < 0 && 'text-destructive')}>
                    {grams(m[k])}
                  </td>
                ))}
                <td className={cn(td(paper), 'text-right tabular-nums')}>{m.pieces_now}</td>
                <td className={cn(td(paper), 'text-right tabular-nums')}>{grams(m.fine_now_g)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Block>
      {!paper && (
        <section className="grid gap-10 rounded-lg border bg-card p-6 shadow-sm md:grid-cols-2">
          {['preparedBy', 'checkedBy'].map((k) => (
            <div key={k} className="space-y-4">
              <h3 className="text-base font-semibold">{t(`reports.closing.${k}`)}</h3>
              {['name', 'signature', 'date'].map((f) => (
                <div key={f} className="flex items-end gap-3">
                  <span className="w-20 shrink-0 text-xs font-medium text-muted-foreground">{t(`reports.closing.${f}`)}</span>
                  <div className="h-6 flex-1 border-b" />
                </div>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Audit log: newest first; each entry opens to show what changed.

const ACTION_TONE = { create: 'grey', update: 'amber', approve: 'blue', reject: 'red', cancel: 'red', delete: 'red', login: 'grey' };
const label = (k) => k.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
const isChange = (x) => x && typeof x === 'object' && !Array.isArray(x) && ('from' in x || 'to' in x);
const show = (x) => (x == null || x === '' ? '—' : typeof x === 'object' ? JSON.stringify(x) : String(x));

// What changed, as in Stitch: Field / Old value (struck through) / New value. Entries that only
// hold values (a creation, an approval) show Field / Value.
function Changes({ changes }) {
  const { t } = useTranslation();
  const entries = changes && typeof changes === 'object' ? Object.entries(changes) : [];
  if (!entries.length) return <p className="text-muted-foreground">{t('reports.audit.noChanges')}</p>;
  const diffs = entries.every(([, x]) => isChange(x));
  const cell = 'px-4 py-2';
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className={cn(cell, 'w-1/3 font-medium')}>{t('reports.audit.field')}</th>
            {diffs ? (
              <>
                <th className={cn(cell, 'font-medium')}>{t('reports.audit.oldValue')}</th>
                <th className={cn(cell, 'font-medium')}>{t('reports.audit.newValue')}</th>
              </>
            ) : (
              <th className={cn(cell, 'font-medium')}>{t('reports.audit.value')}</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {entries.map(([k, x]) => (
            <tr key={k}>
              <td className={cn(cell, 'text-muted-foreground')}>{label(k)}</td>
              {diffs ? (
                <>
                  <td className={cn(cell, 'break-all text-muted-foreground', x.from != null && 'line-through')}>{show(x.from)}</td>
                  <td className={cn(cell, 'break-all font-semibold')}>{show(x.to)}</td>
                </>
              ) : (
                <td className={cn(cell, 'break-all')}>{show(x)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditView({ data, paper, page, setPage }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => new Set());
  const rows = data?.data ?? [];
  const total = data?.total ?? 0;
  const size = data?.page_size ?? 50;
  const toggle = (id) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <div className="space-y-3">
      <div className={box(paper)}>
        <table className="w-full text-sm">
          <thead className={head(paper)}>
            <tr>
              {!paper && <th className="w-8" />}
              {['time', 'user', 'office', 'action', 'record', 'number'].map((k) => (
                <th key={k} className={th(paper)}>
                  {t(`reports.audit.${k}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={paper ? '' : 'divide-y'}>
            {rows.map((r) => {
              const shown = paper || open.has(r.id);
              return (
                <Fragment key={r.id}>
                  <tr className={paper ? 'border-b border-paper-line align-top' : cn('align-top', shown && 'bg-muted/40')}>
                    {!paper && (
                      <td className="pl-2 pt-1.5">
                        <Button variant="ghost" size="icon-xs" aria-label={t('reports.audit.details', { id: r.id })} aria-expanded={shown} onClick={() => toggle(r.id)}>
                          {shown ? <ChevronDown /> : <ChevronRight />}
                        </Button>
                      </td>
                    )}
                    <td className={cn(td(paper), 'whitespace-nowrap')}>{dateTime(r.created_at)}</td>
                    <td className={cn(td(paper), 'font-medium')}>{r.user?.name ?? t('reports.audit.system')}</td>
                    <td className={td(paper)}>{r.user?.office ?? '—'}</td>
                    <td className={td(paper)}>
                      {paper ? (
                        t(`reports.audit.actions.${r.action}`, { defaultValue: r.action.replaceAll('_', ' ') })
                      ) : (
                        <Tone tone={ACTION_TONE[r.action] ?? 'grey'}>{t(`reports.audit.actions.${r.action}`, { defaultValue: r.action.replaceAll('_', ' ') })}</Tone>
                      )}
                    </td>
                    <td className={td(paper)}>{t(`reports.audit.tables.${r.table_name}`, { defaultValue: r.table_name.replaceAll('_', ' ') })}</td>
                    <td className={cn(td(paper), 'font-medium')}>{r.number ?? (r.record_id != null ? `#${r.record_id}` : '—')}</td>
                  </tr>
                  {shown && !paper && (
                    <tr className="bg-muted/40">
                      <td />
                      <td colSpan={6} className="px-4 pb-4 pt-1 text-sm">
                        <Changes changes={r.changes} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  {t('reports.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!paper && total > size && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{t('stock.showing', { from: (page - 1) * size + 1, to: Math.min(page * size, total), total })}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
              {t('stock.prev')}
            </Button>
            <Button variant="outline" size="sm" disabled={page * size >= total} onClick={() => setPage(page + 1)}>
              {t('stock.next')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
