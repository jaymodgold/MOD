import { useSyncExternalStore } from 'react';

// Screen classes (B1.10): phone < 640px, tablet 640–1023px, desktop ≥ 1024px (Tailwind sm / lg).
export const PHONE = '(max-width: 639px)';
export const DESKTOP = '(min-width: 1024px)';

export function useMedia(query) {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener?.('change', cb);
      return () => m.removeEventListener?.('change', cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const usePhone = () => useMedia(PHONE);
export const useDesktop = () => useMedia(DESKTOP);
