import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Boxes, BookOpen, CalendarCheck, History, Landmark, ReceiptText, Scale, TrendingUp } from 'lucide-react';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { PageHeader } from '../setup/common';
import { REPORTS, allowed } from './defs';

// Report centre (Stitch "MOD Gold — Report centre"): a card per report the user may see, plus
// party balances, which live in the Party ledger.

const ICONS = { positions: Scale, 'purchases-sales': ReceiptText, stock: Boxes, 'cash-book': Landmark, 'profit-loss': TrendingUp, 'daily-closing': CalendarCheck, 'audit-log': History };

function Card({ to, icon: Icon, title, text }) {
  return (
    <Link to={to} className="group flex flex-col gap-2 rounded-lg border bg-card p-5 shadow-sm transition-colors hover:bg-muted/40">
      <div className="flex items-center gap-2">
        <Icon className="size-5 text-primary" />
        <h2 className="font-semibold">{title}</h2>
        <ArrowRight className="ml-auto size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </div>
      <p className="text-sm text-muted-foreground">{text}</p>
    </Link>
  );
}

export default function ReportCentre() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const mine = REPORTS.filter((r) => allowed(user, r));
  return (
    <div className="space-y-6">
      <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {mine.map((r) => (
          <Card key={r.key} to={`/bullion/reports/${r.key}`} icon={ICONS[r.key]} title={t(`reports.names.${r.key}`)} text={t(`reports.about.${r.key}`)} />
        ))}
        {can(user, 'bullion', 'bullion.ledger.view') && <Card to="/bullion/ledger" icon={BookOpen} title={t('reports.names.balances')} text={t('reports.about.balances')} />}
      </div>
    </div>
  );
}
