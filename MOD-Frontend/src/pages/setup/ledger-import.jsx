import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FileUp, SearchCheck, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { isAdmin } from '@/pages/swap/roles';
import { PageHeader, Table } from './common';
import { AREAS, readBackup } from './ledger-import-data.js';

// Ledger import (B17): an Admin uploads the Gold Settlement Ledger's backup file, checks the
// preview (what is new, what will be created, every problem), then imports it all at once.
// The server runs the whole import and rolls back for the preview; it commits only without problems.

const NONE = '__none';

function AccountSelect({ id, label, type, accounts, value, onChange }) {
  const { t } = useTranslation();
  const list = accounts.filter((a) => a.account_type === type);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : Number(v))}>
        <SelectTrigger id={id} className="w-full" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t('ledgerImport.noAccount')}</SelectItem>
          {list.map((a) => (
            <SelectItem key={a.id} value={String(a.id)}>{`${a.name} · ${a.currency_code}`}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export default function LedgerImport() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [office, setOffice] = useState(null);
  const [acc, setAcc] = useState({ cash: null, bank: null, mobile_money: null });
  const [file, setFile] = useState(null); // { name, backup }
  const [fileError, setFileError] = useState(null);
  const [result, setResult] = useState(null);

  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data });
  const accounts = useQuery({ queryKey: ['cash', 'accounts', false], queryFn: async () => (await api('/bullion/accounts?page_size=200&status=active')).data });
  const officeAccounts = (accounts.data ?? []).filter((a) => a.location?.id === office);

  const body = () => ({ location_id: office, accounts: acc, backup: file.backup });
  const preview = useMutation({
    mutationFn: () => api('/ledger-import/preview', { method: 'POST', body: body() }),
    onSuccess: (r) => setResult(r.data),
    onError: (e) => toast.error(e.message),
  });
  const run = useMutation({
    mutationFn: () => api('/ledger-import', { method: 'POST', body: body() }),
    onSuccess: (r) => {
      setResult(r.data);
      if (r.data.imported) {
        toast.success(t('ledgerImport.done'));
        qc.invalidateQueries();
      } else toast.error(t('ledgerImport.refused'));
    },
    onError: (e) => toast.error(e.message),
  });

  if (!isAdmin(user)) return <p className="text-muted-foreground">{t('ledgerImport.adminOnly')}</p>;

  async function pick(e) {
    const f = e.target.files?.[0];
    setResult(null);
    setFile(null);
    setFileError(null);
    if (!f) return;
    const backup = readBackup(await f.text());
    if (backup) setFile({ name: f.name, backup });
    else setFileError(t('ledgerImport.notBackup', { name: f.name }));
  }
  const busy = preview.isPending || run.isPending;
  const ready = office && file;
  const changeOffice = (v) => {
    setOffice(Number(v));
    setAcc({ cash: null, bank: null, mobile_money: null });
    setResult(null);
  };
  const setAccount = (k) => (v) => {
    setAcc((a) => ({ ...a, [k]: v }));
    setResult(null);
  };

  const countRows = result ? AREAS.map((a) => ({ id: a, area: a, ...result.counts[a] })) : [];
  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.ledger-import')} subtitle={t('ledgerImport.subtitle')} />

      <section className="space-y-4 rounded-lg border bg-card p-4">
        <div className="space-y-1.5">
          <label htmlFor="li-file" className="text-sm font-medium">{t('ledgerImport.file')}</label>
          <div className="flex flex-wrap items-center gap-3">
            <input id="li-file" type="file" accept="application/json,.json" onChange={pick} className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-sm" />
            {file && (
              <span className="flex items-center gap-1 text-sm text-muted-foreground">
                <FileUp className="size-4" /> {file.name}
                {file.backup.at && ` · ${t('ledgerImport.madeOn', { date: file.backup.at.slice(0, 10) })}`}
              </span>
            )}
          </div>
          {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}
          <p className="text-xs text-muted-foreground">{t('ledgerImport.fileHint')}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label htmlFor="li-office" className="text-sm font-medium">{t('ledgerImport.office')}</label>
            <Select value={office ? String(office) : ''} onValueChange={changeOffice}>
              <SelectTrigger id="li-office" className="w-full" aria-label={t('ledgerImport.office')}>
                <SelectValue placeholder={t('ledgerImport.chooseOffice')} />
              </SelectTrigger>
              <SelectContent>
                {(offices.data ?? []).map((o) => (
                  <SelectItem key={o.id} value={String(o.id)}>{`${o.code} · ${o.name}`}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {office && (
            <>
              <AccountSelect id="li-cash" label={t('ledgerImport.cash')} type="cash" accounts={officeAccounts} value={acc.cash} onChange={setAccount('cash')} />
              <AccountSelect id="li-bank" label={t('ledgerImport.bank')} type="bank" accounts={officeAccounts} value={acc.bank} onChange={setAccount('bank')} />
              <AccountSelect id="li-mm" label={t('ledgerImport.mobile')} type="mobile_money" accounts={officeAccounts} value={acc.mobile_money} onChange={setAccount('mobile_money')} />
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!ready || busy} onClick={() => preview.mutate()}>
            <SearchCheck /> {preview.isPending ? t('ledgerImport.checking') : t('ledgerImport.preview')}
          </Button>
          <Button disabled={!ready || busy || !result || result.imported || result.problems.length > 0} onClick={() => run.mutate()}>
            <Upload /> {run.isPending ? t('ledgerImport.importing') : t('ledgerImport.import')}
          </Button>
        </div>
      </section>

      {result && (
        <div className="space-y-6">
          <div
            role="status"
            className={`rounded-lg border-l-4 bg-card p-4 text-sm ${result.imported ? 'border-l-emerald-500' : result.problems.length ? 'border-l-destructive' : 'border-l-sky-500'}`}
          >
            {result.imported
              ? t('ledgerImport.importedMsg')
              : result.problems.length
                ? t('ledgerImport.problemsMsg', { count: result.problems.length })
                : t('ledgerImport.readyMsg')}
          </div>

          <Table
            columns={[
              { key: 'area', label: t('ledgerImport.area'), title: true, render: (r) => t(`ledgerImport.areas.${r.area}`) },
              { key: 'in_file', label: t('ledgerImport.inFile'), align: 'right', render: (r) => r.in_file },
              { key: 'imported', label: result.imported ? t('ledgerImport.imported') : t('ledgerImport.new'), align: 'right', render: (r) => r.imported },
              { key: 'already', label: t('ledgerImport.already'), align: 'right', render: (r) => r.already },
              { key: 'failed', label: t('ledgerImport.failed'), align: 'right', render: (r) => (r.failed ? <span className="text-destructive">{r.failed}</span> : 0) },
            ]}
            rows={countRows}
            rowLabel={(r) => t(`ledgerImport.areas.${r.area}`)}
          />

          {['suppliers', 'labs', 'delivery_parties'].some((k) => result.created[k].length) || result.changed.length ? (
            <section className="space-y-2 rounded-lg border bg-card p-4 text-sm">
              <h2 className="font-semibold">{t('ledgerImport.lists')}</h2>
              {['suppliers', 'labs', 'delivery_parties'].map(
                (k) =>
                  result.created[k].length > 0 && (
                    <p key={k}>
                      <span className="font-medium">{t(`ledgerImport.created.${k}`, { count: result.created[k].length })}</span> {result.created[k].join(', ')}
                    </p>
                  ),
              )}
              {result.changed.length > 0 && (
                <p>
                  <span className="font-medium">{t('ledgerImport.changed')}</span> {result.changed.join(', ')}
                </p>
              )}
            </section>
          ) : null}

          {result.problems.length > 0 && (
            <section className="space-y-2">
              <h2 className="font-semibold">{t('ledgerImport.problems')}</h2>
              <Table
                columns={[
                  { key: 'area', label: t('ledgerImport.area'), render: (p) => t(`ledgerImport.areas.${p.area}`) },
                  { key: 'ref', label: t('ledgerImport.ref'), title: true, render: (p) => <span className="font-medium">{p.ref ?? '—'}</span> },
                  { key: 'message', label: t('ledgerImport.problem'), render: (p) => p.message },
                ]}
                rows={result.problems.map((p, i) => ({ ...p, id: i }))}
                rowLabel={(p) => p.ref ?? p.message}
              />
            </section>
          )}

          <p className="text-xs text-muted-foreground">
            {t('ledgerImport.notImported')}
            {result.groups.length > 0 && ` ${t('ledgerImport.groupsNote', { list: result.groups.join(', ') })}`}
          </p>
        </div>
      )}
    </div>
  );
}
