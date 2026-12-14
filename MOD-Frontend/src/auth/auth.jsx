import { AuthContext } from './use-auth';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const ME = ['auth', 'me'];

// Loads the session from /auth/me. A 401 simply means "not signed in".
export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ME,
    queryFn: async ({ signal }) => {
      try {
        return (await api('/auth/me', { signal })).user;
      } catch (e) {
        if (e.status === 401) return null;
        throw e;
      }
    },
    staleTime: Infinity,
  });

  const login = useMutation({
    mutationFn: (body) => api('/auth/login', { method: 'POST', body }),
    meta: { silent: true },
    onSuccess: (data) => qc.setQueryData(ME, data.user),
  });

  const logout = useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      qc.clear();
      qc.setQueryData(ME, null);
    },
  });

  const changePassword = useMutation({
    mutationFn: (body) => api('/auth/change-password', { method: 'POST', body }),
    meta: { silent: true },
    onSuccess: () => qc.setQueryData(ME, (u) => (u ? { ...u, mustChangePassword: false } : u)),
  });

  const value = { user: me.data ?? null, loading: me.isPending, error: me.error, login, logout, changePassword };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

