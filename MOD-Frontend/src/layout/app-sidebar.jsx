import { NavLink, useLocation, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChevronsUpDown, Gem, LogOut } from 'lucide-react';
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from '@/components/ui/sidebar';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { useAuth } from '@/auth/use-auth';
import { menuFor } from '@/nav/menus';
import { useApprovalCount } from './use-approval-count';

function UserMenu() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username;
  const initials = name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const role = user.roles?.[0]?.code;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" aria-label={t('shell.userMenu')} className="rounded-lg hover:bg-muted">
          <Avatar className="size-8">
            <AvatarFallback className="bg-secondary text-xs font-medium text-foreground">{initials}</AvatarFallback>
          </Avatar>
          <div className="grid flex-1 text-left text-sm leading-tight">
            <span className="truncate font-medium">{name}</span>
            {role && <span className="truncate text-[11px] font-medium text-muted-foreground">{t(`roles.${role}`, role)}</span>}
          </div>
          <ChevronsUpDown className="ml-auto size-4" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <DropdownMenuLabel className="font-normal text-muted-foreground">{user.username}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => logout.mutate()}>
          <LogOut /> {t('home.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppSidebar() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const { pathname } = useLocation();
  const { setOpenMobile } = useSidebar();
  const counts = useApprovalCount(user, module);
  const inbox = counts.data?.inbox ?? 0;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild className="gap-3 rounded-lg px-2">
              <NavLink to={`/${module}/dashboard`}>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-foreground">
                  <Gem className="size-5" strokeWidth={1.5} />
                </span>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate text-lg font-semibold tracking-tight">{t('app.name')}</span>
                  <span className="truncate text-[11px] font-medium text-muted-foreground">{t('shell.tagline')}</span>
                </div>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {menuFor(user, module).map((g, i) => (
          <SidebarGroup key={g.group ?? i}>
            {g.group && <SidebarGroupLabel className="h-6 px-2.5 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{t(`nav.groups.${g.group}`)}</SidebarGroupLabel>}
            <SidebarGroupContent>
              <SidebarMenu>
                {g.items.map((item) => (
                  <SidebarMenuItem key={item.key}>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname.startsWith(`/${module}/${item.key}`)}
                      className="h-9 gap-3 rounded-lg px-2.5 text-muted-foreground data-active:font-semibold data-active:text-primary"
                      tooltip={t(`nav.${item.key}`)}
                    >
                      <NavLink to={`/${module}/${item.key}`} onClick={() => setOpenMobile(false)}>
                        <item.icon />
                        <span>{t(`nav.${item.key}`)}</span>
                      </NavLink>
                    </SidebarMenuButton>
                    {item.badge === 'approvals' && inbox > 0 && (
                      <SidebarMenuBadge className="rounded-full bg-primary px-2 text-[11px] text-primary-foreground peer-data-active/menu-button:text-primary-foreground">{inbox}</SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border pt-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <UserMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
