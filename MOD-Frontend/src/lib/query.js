import { QueryClient, QueryCache, MutationCache } from '@tanstack/react-query';
import { toast } from 'sonner';
import i18n from '@/i18n';

// Message for an API error: translated by code when we know it, else the server text.
export function errorMessage(err) {
  const key = `errors.${err?.code}`;
  if (err?.code && i18n.exists(key)) return i18n.t(key);
  return err?.message || i18n.t('errors.UNKNOWN');
}

export function makeQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      // 401 is handled by the sign-in guard; other failures get a toast.
      onError: (err, query) => {
        if (err?.status !== 401 && !query.meta?.silent) toast.error(errorMessage(err));
      },
    }),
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
