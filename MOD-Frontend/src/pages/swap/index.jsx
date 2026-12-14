import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Play, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { Field, FormDialog, PageHeader } from '../setup/common';
import { Segmented } from '../rates/chart';
import { canDecide, isAdmin } from './roles';
import Waiting from './waiting';
import Positions from './positions';
import History from './history';
import Rates from './rates';

// Swap (B6): the daily charge on unfixed metal. Tabs: charges waiting for Finance, net positions,
// history, and default rates with party settings. "Print statement" opens a party's statement for a
// period; Admin can run the daily job now (e.g. after entering a missed rate).

function StatementDialog({ onClose }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ party: '', metal: 'gold', from: '', to: '' });
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x?.target ? x.target.value : x }));
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const ok = v.party && v.from && v.to && v.from <= v.to;
  const open = (e) => {
    e.preventDefault();
    if (!ok) return;
    window.open(`/print/bullion/swap-statement?${new URLSearchParams(v)}`, '_blank', 'noopener');
    onClose();
  };
  return (
    <FormDialog open title={t('swap.statement')} description={t('swap.statementText')} onClose={onClose} saving={!ok} saveLabel={t('swap.openStatement')} onSubmit={open}>
      <Field id="st_party" label={t('invoices.party')}>
        <Select value={v.party || undefined} onValueChange={(x) => x && set('party')(x)}>
          <SelectTrigger id="st_party" className="w-full">
            <SelectValue placeholder={t('swap.pickParty')} />
          </SelectTrigger>
          <SelectContent position="popper">
            {(parties.data ?? []).map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>
                {p.name} ({p.party_code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="st_metal" label={t('reception.metal')}>
        <Segmented label={t('reception.metal')} value={v.metal} onChange={set('metal')} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="st_from" label={t('swap.from')}>
          <Input id="st_from" type="date" value={v.from} onChange={set('from')} />
        </Field>
        <Field id="st_to" label={t('swap.to')}>
          <Input id="st_to" type="date" value={v.to} onChange={set('to')} />
        </Field>
      </div>
    </FormDialog>
  );
}

export default function Swap() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [printing, setPrinting] = useState(false);
  const run = useMutation({
    mutationFn: () => api('/bullion/swap/run', { method: 'POST', body: {} }),
    onSuccess: () => (toast.success(t('swap.ran')), qc.invalidateQueries({ queryKey: ['swap'] })),
  });
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.swap')}
        subtitle={t('swap.subtitle')}
        action={
          <div className="flex flex-wrap gap-2">
            {isAdmin(user) && (
              <Button variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
                <Play /> {t('swap.runNow')}
              </Button>
            )}
            <Button variant="outline" onClick={() => setPrinting(true)}>
              <Printer /> {t('swap.printStatement')}
            </Button>
          </div>
        }
      />
      <Tabs defaultValue={canDecide(user) ? 'waiting' : 'positions'}>
        <TabsList>
          <TabsTrigger value="waiting">{t('swap.tabs.waiting')}</TabsTrigger>
          <TabsTrigger value="positions">{t('swap.tabs.positions')}</TabsTrigger>
          <TabsTrigger value="history">{t('swap.tabs.history')}</TabsTrigger>
          <TabsTrigger value="rates">{t('swap.tabs.rates')}</TabsTrigger>
        </TabsList>
        <TabsContent value="waiting" className="pt-4">
          <Waiting />
        </TabsContent>
        <TabsContent value="positions" className="pt-4">
          <Positions />
        </TabsContent>
        <TabsContent value="history" className="pt-4">
          <History />
        </TabsContent>
        <TabsContent value="rates" className="pt-4">
          <Rates />
        </TabsContent>
      </Tabs>
      {printing && <StatementDialog onClose={() => setPrinting(false)} />}
    </div>
  );
}
