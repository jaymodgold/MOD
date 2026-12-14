import { useMemo, useState } from 'react';
import { OfficeContext } from './use-office';
import { useAuth } from '@/auth/use-auth';

const KEY = 'mod-office';

// The office the screens filter by. Users who see every office pick one (or all, null);
// everyone else is fixed to their own office.
export function OfficeProvider({ children }) {
  const { user } = useAuth();
  const seesAll = Object.values(user?.access ?? {}).some((a) => a.scope?.type === 'all');
  const [picked, setPicked] = useState(() => {
    const v = localStorage.getItem(KEY);
    return v ? Number(v) : null;
  });
  const value = useMemo(() => {
    const setOffice = (id) => {
      setPicked(id);
      if (id == null) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, String(id));
    };
    return { seesAll, officeId: seesAll ? picked : (user?.location?.id ?? null), setOffice };
  }, [seesAll, picked, user]);
  return <OfficeContext.Provider value={value}>{children}</OfficeContext.Provider>;
}

