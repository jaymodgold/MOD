import { useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { shortDate } from '@/lib/format';
import { PageHeader } from '../setup/common';
import { allowed, apiQuery, reportByKey, values } from './defs';
import { Filters } from './filters';
import { ReportBody } from './body';
import { useReport } from './use-report';

// One bullion report: filters (kept in the URL), its body, Excel (CSV from the API) and Print.

export default function Report() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { name } = useParams();
  const [today] = useState(() => shortDate(new Date()));
  const [params, setParams] = useSearchParams();
  const def = reportByKey(name);
  const ok = allowed(user, def);
  const v = def ? values(def, params) : {};
  const page = Number(params.get('page') ?? 1);
  const ready = ok && (!def.needs || !!apiQuery(def, v));
  const q = useReport(def, v, page, ready);
  if (!ok) return <Navigate to="/bullion/reports" replace />;
  const set = (k, x) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set(k, x);
        if (k !== 'page') n.delete('page');
        return n;
      },
      { replace: true },
    );
  const printQuery = new URLSearchParams(Object.entries({ ...v, ...(def.view === 'audit' && { page: String(page) }) }).filter(([, x]) => x));
  return (
    <div className="space-y-6">
      <Link to="/bullion/reports" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t('reports.title')}
      </Link>
      <PageHeader
        title={t(`reports.titles.${def.key}`)}
        subtitle={t(`reports.about.${def.key}`, { date: today })}
        action={
          ready && (
            <div className="flex gap-2">
              <Button variant="outline" asChild>
                <Link to={`/print/bullion/report/${def.key}?${printQuery}`} target="_blank" rel="noreferrer">
                  <Printer /> {t('reports.print')}
                </Link>
              </Button>
              {!def.noCsv && (
                <Button asChild>
                  <a href={`/api/bullion/reports/${def.api}?${apiQuery(def, v, { format: 'csv' })}`} download={`${def.key}.csv`}>
                    <Download /> {t('reports.csv')}
                  </a>
                </Button>
              )}
            </div>
          )
        }
      />
      <Filters def={def} v={v} set={set} />
      {!ready ? (
        <p className="rounded-lg border bg-card px-5 py-10 text-center text-sm text-muted-foreground">{t('reports.pickAccountFirst')}</p>
      ) : q.isPending ? (
        <Skeleton className="h-48" />
      ) : q.isError ? (
        <p className="text-sm text-destructive">{q.error.message}</p>
      ) : (
        <ReportBody def={def} v={v} data={q.data} page={page} setPage={(n) => set('page', String(n))} />
      )}
    </div>
  );
}
