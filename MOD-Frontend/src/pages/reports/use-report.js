import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { apiQuery } from './defs';

/** Fetches a report; the audit log keeps its paging, the others return `data`. */
export function useReport(def, v, page, enabled) {
  const query = def ? apiQuery(def, v, def.view === 'audit' ? { page: String(page), page_size: '50' } : {}) : '';
  return useQuery({
    queryKey: ['reports', def?.key, query],
    queryFn: async () => {
      const body = await api(`/bullion/reports/${def.api}?${query}`);
      return def.view === 'audit' ? body : body.data;
    },
    enabled,
  });
}
