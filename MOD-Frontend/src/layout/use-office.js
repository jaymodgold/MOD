import { createContext, useContext } from 'react';

export const OfficeContext = createContext(null);

export function useOffice() {
  return useContext(OfficeContext);
}
