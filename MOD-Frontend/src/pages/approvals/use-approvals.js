import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';

const VIEW = { waiting: 'inbox', history: 'history', mine: 'mine' };

export function useApprovalList(tab, filters) {
  const params = new URLSearchParams({ view: VIEW[tab], page_size: '100' });
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  return useQuery({
    queryKey: ['approvals', 'list', tab, filters],
    queryFn: ({ signal }) => api(`/approvals?${params}`, { signal }),
    placeholderData: (prev) => prev,
  });
}

export function useApproval(id) {
  return useQuery({
    queryKey: ['approvals', 'one', id],
    queryFn: async ({ signal }) => (await api(`/approvals/${id}`, { signal })).data,
    enabled: !!id,
  });
}

/** Decisions, bulk approve and cancel; each refreshes lists, counts and the dashboard. */
export function useApprovalActions() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['approvals'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const decide = useMutation({
    mutationFn: ({ id, decision, note }) => api(`/approvals/${id}/decision`, { method: 'POST', body: { decision, note } }),
    onSuccess: (_d, v) => {
      toast.success(t(`approvals.done.${v.decision}`));
      refresh();
    },
  });
  // A rejected or sent-back decision taken back: the request waits again (the reason is kept in the history).
  const reopen = useMutation({
    mutationFn: ({ id, note }) => api(`/approvals/${id}/reopen`, { method: 'POST', body: { note } }),
    onSuccess: () => {
      toast.success(t('approvals.done.reopen'));
      refresh();
    },
  });
  const bulk = useMutation({
    mutationFn: (ids) => api('/approvals/bulk-approve', { method: 'POST', body: { ids } }),
    onSuccess: ({ data }) => {
      const ok = data.filter((r) => r.ok).length;
      const failed = data.filter((r) => !r.ok);
      if (ok) toast.success(t('approvals.done.bulk', { count: ok }));
      for (const f of failed) toast.error(`#${f.id}: ${f.message}`);
      refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: (id) => api(`/approvals/${id}/cancel`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success(t('approvals.done.cancel'));
      refresh();
    },
  });
  return { decide, reopen, bulk, cancel };
}
