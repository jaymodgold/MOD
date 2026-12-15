import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { LanguageSwitch } from '@/components/language-switch';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { ModuleSwitch } from './module-switch';
import { OfficePicker } from './office-picker';
import { GlobalSearch } from './global-search';
import { useApprovalCount } from './use-approval-count';

function ApprovalBell() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const inbox = useApprovalCount(user, module).data?.inbox ?? 0;
  if (!can(user, module, 'approvals.view')) return null;
  return (
    <Button variant="ghost" size="icon" asChild className="relative">
      <Link to={`/${module}/approvals`} aria-label={t('shell.bell', { count: inbox })}>
        <Bell />
        {inbox > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive" />}
      </Link>
    </Button>
  );
}

// Top bar from the Stitch dashboards. On phones the module switch drops to its own row.
export function Topbar() {
  return (
    <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
      <div className="flex h-16 items-center gap-2 px-3 sm:gap-4 sm:px-6">
        <SidebarTrigger />
        <ModuleSwitch className="hidden md:inline-flex" />
        <div className="ml-auto flex items-center gap-1 sm:gap-3">
          <OfficePicker />
          <GlobalSearch />
          <div className="hidden sm:block">
            <LanguageSwitch />
          </div>
          <ThemeToggle />
          <ApprovalBell />
        </div>
      </div>
      <div className="px-3 pb-3 md:hidden">
        <ModuleSwitch className="flex w-full" />
      </div>
    </header>
  );
}
