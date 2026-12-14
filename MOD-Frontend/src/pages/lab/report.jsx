import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Attachments } from '@/components/attachments';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { fmtValue, REPORT_ROWS } from './rows';

// One lab report. Never edited: a retest is a new report and the latest one counts.

export default function LabReport() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const q = useQuery({ queryKey: ['lab', 'report', id], queryFn: async () => (await api(`/bullion/lab/reports/${id}`)).data });
  const back = (
    <Link to="/bullion/lab?tab=reports" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('lab.reports')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) {
    return (
      <div className="space-y-4">
        {back}
        <p className="text-muted-foreground">{t('lab.notFound')}</p>
      </div>
    );
  }
  const r = q.data;
  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{r.report_no}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="secondary">{t(`reception.method.${r.test_method}`)}</Badge>
            <Badge variant="secondary">{t(`metal.${r.metal}`)}</Badge>
            <span className="text-muted-foreground">
              {dateTime(r.tested_at)}
              {r.tested_by && ` · ${r.tested_by.first_name} ${r.tested_by.last_name}`}
            </span>
          </div>
        </div>
        <Button variant="outline" asChild>
          <Link to={`/print/bullion/lab/${r.id}`} target="_blank" rel="noreferrer">
            <Printer /> {t('lab.printReport')}
          </Link>
        </Button>
      </div>
      <dl className="grid gap-x-8 gap-y-4 rounded-xl border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-sm text-muted-foreground">{t('lab.piece')}</dt>
          <dd className="font-medium">
            {r.reception ? (
              <Link className="hover:underline" to={`/bullion/reception/${r.reception.id}`}>
                {r.reception.reception_no} · {t('lab.pieceN', { n: r.piece.line_no })}
              </Link>
            ) : (
              r.stock?.stock_code
            )}
          </dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t('reception.supplier')}</dt>
          <dd className="font-medium">{r.reception?.party.name ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">{t('lab.externalLab')}</dt>
          <dd className="font-medium">{r.external_lab_name || '—'}</dd>
        </div>
        {REPORT_ROWS.map(([k, unit]) => (
          <div key={k}>
            <dt className="text-sm text-muted-foreground">{t(`lab.f.${k}`)}</dt>
            <dd className="font-medium tabular-nums">{fmtValue(r[k], unit)}</dd>
          </div>
        ))}
        {r.remarks && (
          <div className="sm:col-span-2 lg:col-span-3">
            <dt className="text-sm text-muted-foreground">{t('reception.remarks')}</dt>
            <dd>{r.remarks}</dd>
          </div>
        )}
      </dl>
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">{t('files.title')}</h2>
        <Attachments tableName="bullion_lab_report" recordId={r.id} canEdit={can(user, 'bullion', 'bullion.reception.manage')} />
      </div>
    </div>
  );
}
