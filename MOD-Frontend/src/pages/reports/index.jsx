import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Boxes, BookOpen, CalendarCheck, History, Landmark, ReceiptText, Scale, TrendingUp } from 'lucide-react';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { PageHeader } from '../setup/common';
import { REPORTS, allowed } from './defs';

// Report centre (Stitch "MOD Gold — Report centre"): a card per report the user may see, plus
// party balances, which live in the Party ledger.

const ICONS = { positions: Scale, 'purchases-sales': ReceiptText, stock: Boxes, 'cash-book': Landmark, 'profit-loss': TrendingUp, 'daily-closing': CalendarCheck, 'audit-log': History };

function Card({ to, icon: Icon, title, text }) {
  return (
    <Link to={to} className="group flex flex-col gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-outline hover:bg-muted">
      <span className="flex size-9 items-center justify-center rounded-md border bg-muted text-muted-foreground transition-colors group-hover:text-primary">
        <Icon className="size-[18px]" />
      </span>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="mt-1 truncate text-xs text-muted-foreground" title={text}>
          {text}
        </p>
      </div>
    </Link>
  );
}

// Stitch groups the report cards under "Bullion" and "Money".
const SECTIONS = [
  ['bullion', ['positions', 'purchases-sales', 'stock', 'profit-loss']],
  ['money', ['balances', 'cash-book', 'daily-closing', 'audit-log']],
];

export default function ReportCentre() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const mine = REPORTS.filter((r) => allowed(user, r));
  const cards = Object.fromEntries(mine.map((r) => [r.key, <Card key={r.key} to={`/bullion/reports/${r.key}`} icon={ICONS[r.key]} title={t(`reports.names.${r.key}`)} text={t(`reports.about.${r.key}`)} />]));
  if (can(user, 'bullion', 'bullion.ledger.view')) cards.balances = <Card key="balances" to="/bullion/ledger" icon={BookOpen} title={t('reports.names.balances')} text={t('reports.about.balances')} />;
  return (
    <div className="space-y-6">
      <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />
      {SECTIONS.map(([key, keys]) => {
        const list = keys.map((k) => cards[k]).filter(Boolean);
        if (!list.length) return null;
        return (
          <section key={key} aria-label={t(`reports.sections.${key}`)} className="space-y-3">
            <h2 className="text-base font-semibold">{t(`reports.sections.${key}`)}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{list}</div>
          </section>
        );
      })}
    </div>
  );
}
