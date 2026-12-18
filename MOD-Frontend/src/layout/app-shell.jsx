import { useState } from 'react';
import { Navigate, Outlet, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useDesktop } from '@/lib/use-media';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAuth } from '@/auth/use-auth';
import { AppSidebar } from './app-sidebar';
import { Topbar } from './topbar';
import { OfficeProvider } from './office';

export function AppShell() {
  const { user } = useAuth();
  const { module } = useParams();
  // Desktop: full sidebar. Tablet: icon strip (as in the Stitch tablet designs). The user's
  // toggle is kept per screen class, so turning a tablet does not undo the other choice.
  const desktop = useDesktop();
  const [pref, setPref] = useState({});
  const cls = desktop ? 'desktop' : 'tablet';
  const open = pref[cls] ?? desktop;
  // Amounts use each currency's Decimals setting (lib/format.js money), so the pages wait for the
  // list once. A failure is not shown here: amounts then use 2 decimals. Only the first answer holds
  // the pages back: a later refetch (a failed list asked for again goes back to "pending") must not
  // unmount the page the user is on.
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data, meta: { silent: true }, retry: false });
  const [listed, setListed] = useState(false);
  if (!currencies.isPending && !listed) setListed(true);
  if (!user.modules.includes(module)) return <Navigate to="/" replace />;
  return (
    <OfficeProvider>
      <TooltipProvider delayDuration={300}>
        <SidebarProvider open={open} onOpenChange={(v) => setPref((p) => ({ ...p, [cls]: v }))}>
          <AppSidebar />
          <SidebarInset>
            <Topbar />
            <main className="flex-1 p-4 sm:p-6">
              {(listed || !currencies.isPending) && <Outlet />}
            </main>
          </SidebarInset>
        </SidebarProvider>
      </TooltipProvider>
    </OfficeProvider>
  );
}

