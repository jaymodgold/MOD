import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { grams, longDate } from '@/lib/format';
import { groupLines } from './rules';
import { PaperLogo } from '@/components/paper-logo';

// Count sheet (B20), A4, always light: every tagged piece by category with a box to tick and a
// blank weighed column, then the weight lots with the expected values and blank counted boxes;
// signatures for the counter and the Inventory Manager. In the screen language.

const box = 'inline-block size-4 border border-paper-ink align-middle';

export default function CountSheetPrint() {
  const { t } = useTranslation();
  const { id } = useParams();
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['jcounts', 'one', id], queryFn: async () => (await api(`/jewellery/stock-counts/${id}`)).data });
  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = q.data.count_no;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data]);
  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-paper-muted">{q.error.message}</p>;
  const c = q.data;
  const { groups, lots } = groupLines(c.lines);
  const th = 'border-b border-paper-line px-2 py-1 text-left font-semibold';
  const td = 'border-b border-paper-line px-2 py-1';
  return (
    <div className="min-h-svh bg-[#f8f9ff] py-8 print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/jewellery/stock-counts/${c.id}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {c.count_no}
        </Link>
        <Button onClick={() => window.print()}>
          <Printer /> {t('slip.print')}
        </Button>
      </div>
      <article className="mx-auto max-w-[210mm] space-y-5 bg-white p-10 text-[12px] text-paper-ink shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b border-paper-line pb-3">
          <div>
            <p className="flex items-center gap-2.5 text-lg font-semibold">
              <PaperLogo />
              {t('slip.company')}
            </p>
            <p>{`${c.location.name} (${c.location.code})`}</p>
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('jcount.sheetTitle')}</h1>
            <p className="font-mono">{c.count_no}</p>
            <p className="text-paper-muted">{longDate(c.created_at)}</p>
          </div>
        </header>
        {groups.map((g) => (
          <section key={g.id} className="break-inside-avoid-page">
            <h2 className="mb-1 font-semibold">
              {g.name} <span className="font-normal text-paper-muted">· {t('jstock.pieces', { count: g.lines.length })}</span>
            </h2>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={`${th} w-10`}>✓</th>
                  <th className={th}>{t('jstock.tag')}</th>
                  <th className={th}>{t('jstock.karat')}</th>
                  <th className={th}>{t('jstock.design')}</th>
                  <th className={`${th} text-right`}>{t('jstock.net')}</th>
                  <th className={`${th} w-28 text-right`}>{t('jcount.weighedCol')}</th>
                </tr>
              </thead>
              <tbody>
                {g.lines.map((l) => (
                  <tr key={l.id}>
                    <td className={td}>
                      <span className={box} />
                    </td>
                    <td className={`${td} font-mono`}>{l.jewellery_stock.tag_no}</td>
                    <td className={td}>{l.jewellery_stock.purity_name}</td>
                    <td className={td}>{l.jewellery_stock.design_no ?? ''}</td>
                    <td className={`${td} text-right tabular-nums`}>{grams(l.expected_weight_g)}</td>
                    <td className={`${td} border-l border-paper-line`} />
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        {lots.length > 0 && (
          <section className="break-inside-avoid-page">
            <h2 className="mb-1 font-semibold">{t('jcount.lots')}</h2>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={th}>{t('jcount.lot')}</th>
                  <th className={`${th} text-right`}>{t('jcount.expectedQty')}</th>
                  <th className={`${th} w-24 text-right`}>{t('jcount.countedQty')}</th>
                  <th className={`${th} text-right`}>{t('jcount.expectedGrams')}</th>
                  <th className={`${th} w-28 text-right`}>{t('jcount.countedGrams')}</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((l) => (
                  <tr key={l.id}>
                    <td className={td}>{`${l.jewellery_stock.purity_name} ${l.jewellery_stock.jewellery_category.name}`}</td>
                    <td className={`${td} text-right tabular-nums`}>{l.expected_quantity ?? 0}</td>
                    <td className={`${td} border-l border-paper-line`} />
                    <td className={`${td} text-right tabular-nums`}>{grams(l.expected_weight_g)}</td>
                    <td className={`${td} border-l border-paper-line`} />
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <footer className="grid grid-cols-2 gap-10 pt-10">
          {[t('jcount.signCounter'), t('jcount.signManager')].map((s) => (
            <div key={s} className="border-t border-paper-line pt-1 text-paper-muted">
              {s}
            </div>
          ))}
        </footer>
      </article>
    </div>
  );
}
