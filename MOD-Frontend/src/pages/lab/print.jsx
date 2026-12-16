import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { fmtValue, REPORT_ROWS } from './rows';
import { PaperLogo } from '@/components/paper-logo';

// Printable lab report (Stitch "MOD Gold — Print lab report"), A4, always light. Opens the
// browser print dialog once loaded.

export default function LabReportPrint() {
  const { t } = useTranslation();
  const { id } = useParams();
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['lab', 'report', id], queryFn: async () => (await api(`/bullion/lab/reports/${id}`)).data });

  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = q.data.report_no;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data]);

  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-paper-muted">{t('lab.notFound')}</p>;
  const r = q.data;
  const office = r.location ?? {};
  const address = [office.address, office.city, office.country].filter(Boolean).join(', ');
  const rows = REPORT_ROWS.filter(([k]) => r[k] != null);

  return (
    <div className="min-h-svh bg-[#f8f9ff] py-8 print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/bullion/lab/reports/${r.id}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {r.report_no}
        </Link>
        <Button onClick={() => window.print()}>
          <Printer /> {t('slip.print')}
        </Button>
      </div>
      <article className="mx-auto max-w-[210mm] space-y-6 bg-white p-10 text-[13px] text-paper-ink shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b border-paper-line pb-4">
          <div>
            <p className="flex items-center gap-2.5 text-lg font-semibold">
              <PaperLogo />
              {t('slip.company')}
            </p>
            {office.name && (
              <p>
                {office.name} ({office.code})
              </p>
            )}
            {address && <p className="text-paper-muted">{address}</p>}
            {office.phone && <p className="text-paper-muted">{office.phone}</p>}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('lab.printTitle')}</h1>
            <p className="font-mono">{r.report_no}</p>
            <p className="text-paper-muted">{dateTime(r.tested_at)}</p>
          </div>
        </header>

        <dl className="grid grid-cols-2 gap-x-8 gap-y-2">
          {r.reception && (
            <>
              <div>
                <dt className="text-paper-muted">{t('lab.receptionNo')}</dt>
                <dd className="font-medium">{r.reception.reception_no}</dd>
              </div>
              <div>
                <dt className="text-paper-muted">{t('reception.supplier')}</dt>
                <dd className="font-medium">
                  {r.reception.party.name} ({r.reception.party.party_code})
                </dd>
              </div>
            </>
          )}
          <div>
            <dt className="text-paper-muted">{t('lab.piece')}</dt>
            <dd className="font-medium">
              {r.piece ? `${t('lab.pieceN', { n: r.piece.line_no })} — ${t(`reception.itemType.${r.piece.item_type}`)}${r.piece.description ? ` (${r.piece.description})` : ''}` : r.stock?.stock_code}
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">
              {t('reception.testMethod')} / {t('reception.metal')}
            </dt>
            <dd className="font-medium">
              {t(`reception.method.${r.test_method}`)} / {t(`metal.${r.metal}`)}
              {r.external_lab_name ? ` · ${r.external_lab_name}` : ''}
            </dd>
          </div>
        </dl>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 font-semibold">{t('reception.metric')}</th>
              <th className="py-2 text-right font-semibold">{t('lab.result')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, unit]) => (
              <tr key={k} className="border-b border-paper-line">
                <td className="py-1.5">{t(`lab.f.${k}`)}</td>
                <td className="py-1.5 text-right font-medium tabular-nums">{fmtValue(r[k], unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {r.remarks && (
          <p>
            <span className="text-paper-muted">{t('reception.remarks')}:</span> {r.remarks}
          </p>
        )}

        <div className="grid grid-cols-2 gap-10 pt-10">
          {[
            ['testedSign', r.tested_by ? `${r.tested_by.first_name} ${r.tested_by.last_name}` : ''],
            ['verifiedSign', ''],
          ].map(([k, name]) => (
            <div key={k} className="space-y-8">
              <p className="font-medium">
                {t(`lab.${k}`)} {name && <span className="font-normal text-paper-muted">· {name}</span>}
              </p>
              <p className="border-t border-paper-line pt-1 text-paper-muted">{t(k === 'testedSign' ? 'lab.signDate' : 'lab.stamp')}</p>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
