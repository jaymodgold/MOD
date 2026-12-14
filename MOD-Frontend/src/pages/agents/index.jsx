import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Controller, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { money } from '@/lib/format';
import { ActiveBadge, Field, FormDialog, PageHeader, SearchBox, Table } from '../setup/common';
import { Signed } from '../parties/parts';
import { entries, LEDGER_PERM } from '../parties/helpers';

// Agents from the Stitch design ("MOD Gold — Agents"). Added and edited without approval by
// Accounts, Finance Manager and Admin. Unpaid commission = what we owe the agent in this
// module's ledger (credit balance), one line per currency.

const ALL = 'all';
const PAGE = 50;
const NONE = '__none';
const blank = { name: '', phone: '', email: '', address: '', commission_per_gram: '', commission_per_invoice: '', commission_currency: '', is_active: true };
const DEC4 = /^\d+(\.\d{1,4})?$/;
const DEC2 = /^\d+(\.\d{1,2})?$/;

const plain = (v) => (v == null ? '' : String(Number(v)));
const orNull = (v) => (v === '' || v == null ? null : v);

/** Unpaid commission per currency: a negative ledger balance shown as a positive amount. */
export function Unpaid({ money: m }) {
  const list = entries(m);
  if (!list.length) return <span className="text-muted-foreground">—</span>;
  return list.map(([c, v]) => (
    <Signed key={c} value={v > 0 ? -1 : 0}>
      <span className="block">{money(-v, c)}</span>
    </Signed>
  ));
}

export function AgentForm({ agent, onClose, readOnly }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = agent === 'new';
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data, enabled: !!agent });
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && agent) {
      reset({
        name: agent.name, phone: agent.phone ?? '', email: agent.email ?? '', address: agent.address ?? '',
        commission_per_gram: plain(agent.commission_per_gram), commission_per_invoice: plain(agent.commission_per_invoice),
        commission_currency: agent.commission_currency ?? '', is_active: !!agent.is_active,
      });
    } else reset(blank);
  }, [agent, isNew, reset]);
  const save = useMutation({
    mutationFn: (v) => {
      const body = {
        name: v.name, phone: orNull(v.phone), email: orNull(v.email), address: orNull(v.address),
        commission_per_gram: orNull(v.commission_per_gram), commission_per_invoice: orNull(v.commission_per_invoice),
        commission_currency: orNull(v.commission_currency),
      };
      return isNew ? api('/agents', { method: 'POST', body }) : api(`/agents/${agent.id}`, { method: 'PATCH', body: { ...body, is_active: v.is_active } });
    },
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['agents'] });
      onClose();
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const req = { required: t('signIn.required') };
  const needsCurrency = (v, all) => !(all.commission_per_gram || all.commission_per_invoice) || !!v || t('agents.currencyNeeded');
  return (
    <FormDialog
      open={!!agent}
      title={isNew ? t('agents.new') : readOnly ? agent?.name : t('agents.edit')}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
      readOnly={readOnly}
    >
      <fieldset disabled={readOnly} className="space-y-5">
        {!isNew && agent && (
          <Field id="agent_code" label={t('agents.code')} hint={t('agents.codeAuto')}>
            <Input id="agent_code" value={agent.agent_code} readOnly disabled />
          </Field>
        )}
        <Field id="name" label={t('agents.name')} error={errors.name?.message}>
          <Input id="name" {...register('name', req)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="phone" label={t('offices.phone')} error={errors.phone?.message}>
            <Input id="phone" type="tel" {...register('phone')} />
          </Field>
          <Field id="email" label={t('offices.email')} error={errors.email?.message}>
            <Input id="email" type="email" {...register('email')} />
          </Field>
        </div>
        <Field id="address" label={t('offices.address')} error={errors.address?.message}>
          <Textarea id="address" rows={2} {...register('address')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="commission_per_gram" label={t('agents.perGram')} error={errors.commission_per_gram?.message}>
            <Input id="commission_per_gram" inputMode="decimal" placeholder="0.00" {...register('commission_per_gram', { pattern: { value: DEC4, message: t('agents.max4') } })} />
          </Field>
          <Field id="commission_per_invoice" label={t('agents.perInvoice')} error={errors.commission_per_invoice?.message}>
            <Input id="commission_per_invoice" inputMode="decimal" placeholder="0.00" {...register('commission_per_invoice', { pattern: { value: DEC2, message: t('agents.max2') } })} />
          </Field>
        </div>
        <Field id="commission_currency" label={t('agents.currency')} error={errors.commission_currency?.message}>
          <Controller
            name="commission_currency"
            control={control}
            rules={{ validate: needsCurrency }}
            render={({ field }) => {
              // Active currencies, plus the saved one even if it was deactivated since.
              const codes = (currencies.data ?? []).filter((c) => c.is_active || c.code === field.value).map((c) => c.code);
              if (field.value && !codes.includes(field.value)) codes.push(field.value);
              return (
                <Select
                  key={currencies.isSuccess ? 'ready' : 'loading'}
                  value={field.value || NONE}
                  // Radix may report '' while its options load; that must not wipe the choice.
                  onValueChange={(v) => v && field.onChange(v === NONE ? '' : v)}
                  disabled={readOnly || currencies.isPending}
                >
                  <SelectTrigger id="commission_currency" className="w-full" aria-invalid={!!errors.commission_currency}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value={NONE}>{t('agents.noCurrency')}</SelectItem>
                    {codes.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              );
            }}
          />
        </Field>
        <p className="text-xs text-muted-foreground">{t('agents.commissionHint')}</p>
        {!isNew && (
          <Controller
            name="is_active"
            control={control}
            render={({ field }) => (
              <div className="flex items-center justify-between gap-4 border-t pt-4">
                <div>
                  <label htmlFor="is_active" className="font-medium">
                    {t('setup.active')}
                  </label>
                  <p className="text-xs text-muted-foreground">{t('agents.activeHint')}</p>
                </div>
                <Switch id="is_active" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly} />
              </div>
            )}
          />
        )}
      </fieldset>
    </FormDialog>
  );
}

export default function Agents() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ALL);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const filter = (set) => (v) => (set(v), setPage(1));
  const manage = can(user, module, 'agents.manage');

  const q = useQuery({
    queryKey: ['agents', 'list', { search, status, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status, page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      return api(`/agents?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const rows = q.data?.data ?? [];
  const showBalances = can(user, module, LEDGER_PERM[module]);
  const ids = rows.map((r) => r.id).join(',');
  const bal = useQuery({
    queryKey: ['agents', 'balances', module, ids],
    queryFn: async () => {
      const res = await api(`/${module}/ledger/balances?kind=agent&page_size=200&ids=${ids}`);
      return Object.fromEntries(res.data.map((b) => [b.id, b]));
    },
    enabled: showBalances && rows.length > 0,
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const num = (v) => (v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</span>);

  const columns = [
    { key: 'code', label: t('agents.code'), tablet: false, render: (a) => <span className="font-medium">{a.agent_code}</span> },
    { key: 'name', label: t('agents.name'), title: true, render: (a) => a.name },
    { key: 'phone', label: t('offices.phone'), tablet: false, render: (a) => a.phone ?? '—' },
    { key: 'gram', label: t('agents.perGram'), className: 'text-right', render: (a) => num(a.commission_per_gram) },
    { key: 'invoice', label: t('agents.perInvoice'), className: 'text-right', tablet: false, render: (a) => num(a.commission_per_invoice) },
    { key: 'currency', label: t('agents.currency'), render: (a) => a.commission_currency ?? '—' },
    { key: 'linked', label: t('agents.linked'), className: 'text-right', tablet: false, render: (a) => <span className="tabular-nums">{a.party_count}</span> },
    ...(showBalances ? [{ key: 'unpaid', label: t('agents.unpaid'), className: 'text-right', render: (a) => <Unpaid money={bal.data?.[a.id]?.money} /> }] : []),
    { key: 'status', label: t('setup.status'), render: (a) => <ActiveBadge active={a.is_active} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.agents')}
        subtitle={t('agents.subtitle')}
        action={
          manage && (
            <Button onClick={() => setOpen('new')}>
              <Plus /> {t('agents.new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-3 sm:flex-row">
        <SearchBox value={search} onChange={filter(setSearch)} placeholder={t('agents.search')} />
        <Select value={status} onValueChange={filter(setStatus)}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('setup.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[ALL, 'active', 'inactive'].map((v) => (
              <SelectItem key={v} value={v}>
                {v === ALL ? t('setup.allStatuses') : t(`setup.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Table columns={columns} rows={rows} loading={q.isPending} empty={t('agents.empty')} onRowClick={(a) => navigate(`/${module}/agents/${a.id}`)} rowLabel={(a) => a.name} />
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
      <AgentForm agent={open} onClose={() => setOpen(null)} />
    </div>
  );
}
