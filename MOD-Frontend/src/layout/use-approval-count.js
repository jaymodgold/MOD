import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { can } from '@/nav/menus';

// Pending approvals for the sidebar badge and the bell; refreshed every minute.
export function useApprovalCount(user, module) {
  return useQuery({
    queryKey: ['approvals', 'counts'],
    queryFn: async ({ signal }) => (await api('/approvals/counts', { signal })).data,
    enabled: can(user, module, 'approvals.view'),
    refetchInterval: 60_000,
    meta: { silent: true },
  });
}
