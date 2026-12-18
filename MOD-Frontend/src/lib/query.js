import { QueryClient, QueryCache, MutationCache } from '@tanstack/react-query';
import { toast } from 'sonner';
import i18n from '@/i18n';
import { setCurrencyDecimals } from '@/lib/format';

// Message for an API error: translated by code when we know it, else the server text.
export function errorMessage(err) {
  const key = `errors.${err?.code}`;
  if (err?.code && i18n.exists(key)) return i18n.t(key);
  return err?.message || i18n.t('errors.UNKNOWN');
}

export function makeQueryClient() {
  const queryCache = new QueryCache({
    // 401 is handled by the sign-in guard; other failures get a toast.
    onError: (err, query) => {
      if (err?.status !== 401 && !query.meta?.silent) toast.error(errorMessage(err));
    },
  });
  // Amounts follow each currency's "Decimals" setting: keep it current whenever the list loads.
  queryCache.subscribe((event) => {
    if (event.type === 'updated' && event.action?.type === 'success' && event.query.queryKey[0] === 'currencies') {
      const data = event.query.state.data;
      if (Array.isArray(data)) setCurrencyDecimals(data);
    }
  });
  return new QueryClient({
    queryCache,
    mutationCache: new MutationCache({
      onError: (err, _v, _c, m) => {
        if (!m.meta?.silent) toast.error(errorMessage(err));
      },
    }),
    defaultOptions: {
      queries: { retry: (n, err) => err?.status >= 500 && n < 2, refetchOnWindowFocus: false },
    },
  });
}
