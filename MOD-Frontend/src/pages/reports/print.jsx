import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { dateTime, longDate } from '@/lib/format';
import { allowed, apiQuery, reportByKey, values } from './defs';
import { ReportBody } from './body';
import { useReport } from './use-report';
import { PaperLogo } from '@/components/paper-logo';

// A report on A4 (always light): title, filters used, totals, rows, printed time.

export default function ReportPrint() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { name } = useParams();
  const [params] = useSearchParams();
  const def = reportByKey(name);
  const v = def ? values(def, params) : {};
  const ok = allowed(user, def) && (!def.needs || !!apiQuery(def, v));
  const page = Number(params.get('page') ?? 1);
  const q = useReport(def, v, page, ok);
  const [printedAt] = useState(() => new Date().toISOString()); // when the page opened
  const printed = useRef(false);
  const ready = !!q.data;
  useEffect(() => {
    if (!ready || printed.current) return;
    printed.current = true;
    document.title = t(`reports.names.${name}`);
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [ready, name, t]);
  if (!ok || q.isError) return <p className="p-8 text-paper-muted">{t('reports.notFound')}</p>;
  if (!ready) return <Skeleton className="m-8 h-96" />;
  const used = [
    ...(v.date ? [longDate(`${v.date}T12:00:00`)] : []),
    ...(q.data.office ? [`${q.data.office.name} (${q.data.office.code})`] : []),
    ...(v.from || v.to ? [`${v.from ? longDate(`${v.from}T12:00:00`) : '…'} – ${v.to ? longDate(`${v.to}T12:00:00`) : '…'}`] : []),
    ...(q.data.account ? [`${q.data.account.name} (${q.data.account.currency_code})`] : []),
  ];
  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[297mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/bullion/reports/${name}?${params}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {t(`reports.names.${name}`)}
        </Link>
        <Button onClick={() => window.print()}>
          <Printer /> {t('slip.print')}
        </Button>
      </div>
      <article className="mx-auto max-w-[297mm] space-y-6 bg-white p-10 text-[12px] text-paper-ink shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b border-paper-line pb-4">
          <div>
            <p className="flex items-center gap-2.5 text-lg font-semibold">
              <PaperLogo />
              {t('slip.company')}
            </p>
            {user?.location && (
              <p>
                {user.location.name} ({user.location.code})
              </p>
            )}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t(`reports.names.${name}`)}</h1>
            {used.map((u) => (
              <p key={u} className="text-paper-muted">
                {u}
              </p>
            ))}
            <p className="text-paper-muted">{t('reports.printedAt', { at: dateTime(printedAt) })}</p>
          </div>
        </header>
        <ReportBody def={def} v={v} data={q.data} page={page} paper />
      </article>
    </div>
  );
}

