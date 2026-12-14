import { ReportTable, ReportTotals } from './table';
import { AuditView, ClosingView, ProfitLossView } from './views';

/** A report's content: its own view, or totals and the table. Same on screen and paper. */
export function ReportBody({ def, v, data, paper, page, setPage }) {
  if (def.view === 'pl') return <ProfitLossView def={def} v={v} data={data} paper={paper} />;
  if (def.view === 'closing') return <ClosingView data={data} paper={paper} />;
  if (def.view === 'audit') return <AuditView data={data} paper={paper} page={page} setPage={setPage} />;
  return (
    <>
      <ReportTotals def={def} data={data} paper={paper} />
      <ReportTable def={def} data={data} paper={paper} />
    </>
  );
}
