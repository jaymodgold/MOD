import { useState } from 'react';
import { Navigate, Outlet, useParams } from 'react-router';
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
  if (!user.modules.includes(module)) return <Navigate to="/" replace />;
  return (
    <OfficeProvider>
      <TooltipProvider delayDuration={300}>
        <SidebarProvider open={open} onOpenChange={(v) => setPref((p) => ({ ...p, [cls]: v }))}>
          <AppSidebar />
          <SidebarInset>
            <Topbar />
            <main className="flex-1 p-4 sm:p-6">
              <Outlet />
            </main>
          </SidebarInset>
        </SidebarProvider>
      </TooltipProvider>
    </OfficeProvider>
  );
}

