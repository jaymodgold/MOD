import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, ChevronDown, ChevronRight, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { sumRound } from '@/lib/exact';
import { grams, longDate, money, rateText } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { canDecide, pct } from './roles';

// Waiting tab (Stitch "Swap charges waiting"): charges waiting for Finance, one group per party and
// basis (days, total), opened to see each day. Approve or reject a group, or approve all.

const groupKey = (c) => `${c.party.id}|${c.swap_basis}|${c.currency_code}`;

/** Charges grouped by party, basis and currency, biggest total first. */
function groups(rows) {
  const map = new Map();
  for (const c of rows) {
    const k = groupKey(c);
    if (!map.has(k)) map.set(k, { key: k, party: c.party, basis: c.swap_basis, currency: c.currency_code, rows: [] });
    map.get(k).rows.push(c);
  }
  return [...map.values()].map((g) => ({ ...g, total: sumRound(...g.rows.map((c) => c.amount)), days: new Set(g.rows.map((c) => c.swap_date)).size }));
}

export function ChargeRows({ rows, showStatus = false }) {
  const { t } = useTranslation();
  return (
    <table className="w-full text-sm">
      <thead className="bg-muted text-left text-xs text-muted-foreground">
        <tr>
          <th className="px-3 py-2 font-medium">{t('fixing.date')}</th>
          <th className="px-3 py-2 font-medium">{t('swap.invoiceOrNet')}</th>
          <th className="px-3 py-2 font-medium">{t('swap.side')}</th>
          <th className="px-3 py-2 text-right font-medium">{t('fixing.unfixedG')}</th>
          <th className="px-3 py-2 text-right font-medium">{t('swap.ratePerG')}</th>
          <th className="px-3 py-2 text-right font-medium">{t('swap.pctYear')}</th>
          <th className="px-3 py-2 text-right font-medium">{t('payments.amount')}</th>
          {showStatus && <th className="px-3 py-2 font-medium">{t('setup.status')}</th>}
        </tr>
      </thead>
      <tbody className="divide-y">
        {rows.map((c) => (
          <tr key={c.id}>
            <td className="px-3 py-2 whitespace-nowrap">{longDate(c.swap_date)}</td>
            <td className="px-3 py-2">
              {c.bullion_invoice ? (
                <Link className="hover:underline" to={`/bullion/invoices/${c.bullion_invoice.id}`}>{c.bullion_invoice.invoice_no}</Link>
              ) : (
                t('swap.bases.net_position')
              )}
            </td>
            <td className="px-3 py-2">{t(`swap.sides.${c.position}`)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{grams(c.unfixed_weight_g)}</td>
            <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
              {rateText(c.rate_per_g, c.currency_code)} ({c.rate_session.toUpperCase()})
            </td>
            <td className="px-3 py-2 text-right tabular-nums">{pct(c.swap_pct)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{money(c.amount, c.currency_code)}</td>
            {showStatus && <td className="px-3 py-2">{t(`swap.status.${c.status}`)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RejectDialog({ count, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  return (
    <FormDialog open title={t('swap.rejectTitle', { count })} onClose={onClose} saving={saving || !note.trim()} saveLabel={t('swap.reject')} onSubmit={(e) => (e.preventDefault(), note.trim() && onConfirm(note.trim()))}>
      <Field id="reject_note" label={t('reception.reason')}>
        <Textarea id="reject_note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function Waiting() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState({});
  const [rejecting, setRejecting] = useState(null); // group
  const q = useQuery({ queryKey: ['swap', 'charges', 'pending'], queryFn: async () => (await api('/bullion/swap/charges?status=pending&page_size=200')).data });
  const decider = canDecide(user);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['swap'] });
    qc.invalidateQueries({ queryKey: ['approvals'] });
  };
  const idsOf = (rows) => rows.map((c) => c.approval_request?.id).filter(Boolean);
  const approve = useMutation({
    mutationFn: async (rows) => {
      const ids = idsOf(rows);
      const out = [];
      for (let i = 0; i < ids.length; i += 200) out.push(...(await api('/approvals/bulk-approve', { method: 'POST', body: { ids: ids.slice(i, i + 200) } })).data);
      return out;
    },
    onSuccess: (res) => {
      const ok = res.filter((r) => r.ok).length;
      if (ok) toast.success(t('swap.approved', { count: ok }));
      for (const f of res.filter((r) => !r.ok)) toast.error(`#${f.id}: ${f.message}`);
      refresh();
    },
  });
  const reject = useMutation({
    mutationFn: async ({ rows, note }) => {
      for (const id of idsOf(rows)) await api(`/approvals/${id}/decision`, { method: 'POST', body: { decision: 'reject', note } });
      return idsOf(rows).length;
    },
    onSuccess: (n) => (toast.success(t('swap.rejected', { count: n })), setRejecting(null), refresh()),
    onError: refresh,
  });
  const rows = q.data ?? [];
  const list = groups(rows);
  const busy = approve.isPending || reject.isPending;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('swap.waitingText', { count: rows.length })}</p>
        {decider && rows.length > 0 && (
          <Button disabled={busy} onClick={() => approve.mutate(rows)}>
            <Check /> {t('swap.approveAll')}
          </Button>
        )}
      </div>
      {list.map((g) => {
        const shown = open[g.key];
        return (
          <section key={g.key} className="rounded-lg border bg-card shadow-sm">
            <div className="flex flex-wrap items-center gap-3 p-4">
              <Button variant="ghost" size="icon-sm" aria-expanded={!!shown} aria-label={t('swap.showDays', { name: g.party.name })} onClick={() => setOpen({ ...open, [g.key]: !shown })}>
                {shown ? <ChevronDown /> : <ChevronRight />}
              </Button>
              <div className="min-w-40 flex-1">
                <p className="font-medium">
                  {g.party.name} <span className="text-muted-foreground">({g.party.party_code})</span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {t(`swap.bases.${g.basis}`)} · {t('swap.days', { count: g.days })}
                </p>
              </div>
              <p className="font-semibold tabular-nums">{money(g.total, g.currency)}</p>
              {decider && (
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => approve.mutate(g.rows)} aria-label={t('swap.approveFor', { name: g.party.name })}>
                    <Check /> {t('swap.approve')}
                  </Button>
                  <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => setRejecting(g)} aria-label={t('swap.rejectFor', { name: g.party.name })}>
                    <X /> {t('swap.reject')}
                  </Button>
                </div>
              )}
            </div>
            {shown && (
              <div className="overflow-x-auto border-t">
                <ChargeRows rows={g.rows} />
              </div>
            )}
          </section>
        );
      })}
      {!list.length && <p className="rounded-lg border bg-card shadow-sm px-3 py-8 text-center text-muted-foreground">{q.isPending ? '…' : t('swap.noneWaiting')}</p>}
      {rejecting && <RejectDialog count={rejecting.rows.length} onClose={() => setRejecting(null)} onConfirm={(note) => reject.mutate({ rows: rejecting.rows, note })} saving={reject.isPending} />}
    </div>
  );
}
