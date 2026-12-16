import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Download, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FilterBar, PageHeader, SearchBox } from '../setup/common';
import { Segmented } from '../rates/chart';
import { thisMonth } from '../cash-bank/book';
import { Balances, Ledger } from '../parties/profile';
import { Signed } from '../parties/parts';
import { balancesCsv, download } from './csv';
import { OpeningDialog } from './opening';

// Party ledger (Stitch "MOD Gold — Party ledger"): balances of every supplier/customer (or agent)
// — money per currency, gold and silver grams; positive = they owe us — and the chosen one's
// statement with running balances, each document linked. Print the statement, export the
// balances, enter opening balances (Accounts' wait for Finance; Finance/Admin remove them).

const PAGE = 50;
const statementUrl = (kind, id, from, to) => {
  const q = new URLSearchParams({ [kind === 'party' ? 'party_id' : 'agent_id']: String(id) });
  if (from) q.set('from', new Date(`${from}T00:00:00`).toISOString());
  if (to) q.set('to', new Date(`${to}T23:59:59.999`).toISOString());
  return `/bullion/ledger/statement?${q}`;
};

async function allBalances(kind, search) {
  const out = [];
  for (let page = 1; ; page += 1) {
    const res = await api(`/bullion/ledger/balances?${new URLSearchParams({ kind, page: String(page), page_size: '200', ...(search && { search }) })}`);
    out.push(...res.data);
    if (out.length >= res.total || !res.data.length) return out;
  }
}

function Statement({ kind, who }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [period, setPeriod] = useState(() => thisMonth());
  const now = useQuery({ queryKey: ['ledger', 'statement', kind, who.id, 'now'], queryFn: async () => (await api(statementUrl(kind, who.id))).data });
  const q = useQuery({ queryKey: ['ledger', 'statement', kind, who.id, period], queryFn: async () => (await api(statementUrl(kind, who.id, period.from, period.to))).data, enabled: !!period.from && !!period.to });
  const roles = user?.access?.bullion?.roles ?? [];
  const finance = roles.includes('FINANCE_MANAGER') || roles.includes('ADMIN');
  const remove = useMutation({
    mutationFn: (r) => api(`/bullion/ledger/openings/${r.id}`, { method: 'DELETE' }),
    onSuccess: () => (toast.success(t('ledger.openingRemoved')), qc.invalidateQueries({ queryKey: ['ledger'] })),
  });
  return (
    <section className="space-y-4" aria-label={t('ledger.statementOf', { name: who.name })}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {kind === 'party' ? (
            <Link className="hover:underline" to={`/bullion/parties/${who.id}`}>
              {who.name}
            </Link>
          ) : (
            <Link className="hover:underline" to={`/bullion/agents/${who.id}`}>
              {who.name}
            </Link>
          )}{' '}
          <span className="font-normal text-muted-foreground">({who.party_code ?? who.agent_code})</span>
        </h2>
        <Button variant="outline" asChild>
          <Link to={`/print/bullion/ledger/${kind}/${who.id}?from=${period.from}&to=${period.to}`} target="_blank" rel="noreferrer">
            <Printer /> {t('ledger.printStatement')}
          </Link>
        </Button>
      </div>
      <Balances closing={now.data?.closing} />
      <Ledger
        rows={q.data?.rows ?? []}
        loading={q.isPending}
        from={period.from}
        to={period.to}
        setFrom={(from) => setPeriod((p) => ({ ...p, from }))}
        setTo={(to) => setPeriod((p) => ({ ...p, to }))}
        noMetal={kind === 'agent'}
        onDeleteOpening={finance && can(user, 'bullion', 'bullion.ledger.manage') ? (r) => remove.mutate(r) : undefined}
      />
    </section>
  );
}

export default function PartyLedger() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [kind, setKind] = useState('party');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [opening, setOpening] = useState(false);
  const q = useQuery({
    queryKey: ['ledger', 'balances', kind, search, page],
    queryFn: () => api(`/bullion/ledger/balances?${new URLSearchParams({ kind, page: String(page), page_size: String(PAGE), ...(search && { search }) })}`),
    placeholderData: (prev) => prev,
  });
  const rows = q.data?.data ?? [];
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const current = selected && rows.find((r) => r.id === selected.id) ? selected : null;
  const exportCsv = async () => download(`${kind === 'party' ? 'party' : 'agent'}-balances.csv`, balancesCsv(await allBalances(kind, search), { metal: kind === 'party' }));
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.ledger')}
        subtitle={t('ledger.subtitle')}
        action={
          can(user, 'bullion', 'bullion.ledger.manage') && (
            <Button variant="outline" onClick={() => setOpening(true)}>
              {t('ledger.opening')}
            </Button>
          )
        }
      />
      <FilterBar>
        <Segmented label={t('ledger.who')} value={kind} onChange={(k) => (setKind(k), setPage(1), setSelected(null))} options={['party', 'agent'].map((k) => ({ value: k, label: t(`ledger.kindsPlural.${k}`) }))} />
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('ledger.search')} />
        <Button variant="outline" className="sm:ml-auto" onClick={exportCsv}>
          <Download /> {t('ledger.exportCsv')}
        </Button>
      </FilterBar>
      <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{kind === 'party' ? t('invoices.party') : t('parties.agent')}</th>
              <th className="px-3 py-2 text-right font-medium">{t('ledger.money')}</th>
              {kind === 'party' && <th className="px-3 py-2 text-right font-medium">{t('metal.gold')} g</th>}
              {kind === 'party' && <th className="px-3 py-2 text-right font-medium">{t('metal.silver')} g</th>}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.id} className={cn('cursor-pointer hover:bg-muted/40', current?.id === r.id && 'bg-muted/60')} onClick={() => setSelected(r)}>
                <td className="px-3 py-2">
                  <button type="button" className="text-left font-medium hover:underline" aria-pressed={current?.id === r.id} onClick={() => setSelected(r)}>
                    {r.name}
                  </button>
                  <span className="ml-2 text-xs text-muted-foreground">{r.party_code ?? r.agent_code}</span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {Object.entries(r.money ?? {}).map(([c, v]) => (
                    <Signed key={c} value={Number(v)}>
                      <span className="block">{money(v, c)}</span>
                    </Signed>
                  ))}
                  {!Object.keys(r.money ?? {}).length && '—'}
                </td>
                {kind === 'party' &&
                  ['gold', 'silver'].map((m) => (
                    <td key={m} className="px-3 py-2 text-right tabular-nums">
                      {r.metal?.[m] ? <Signed value={Number(r.metal[m])}>{grams(r.metal[m])}</Signed> : '—'}
                    </td>
                  ))}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">
                  {q.isPending ? '…' : t('ledger.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t('ledger.signHint')}</p>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('rates.prev')}
          </Button>
          <span className="text-muted-foreground">{t('rates.page', { page, pages })}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('rates.next')}
          </Button>
        </div>
      )}
      {current && <Statement key={`${kind}-${current.id}`} kind={kind} who={current} />}
      {opening && <OpeningDialog kind={kind} onClose={() => setOpening(false)} />}
    </div>
  );
}
