import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { OZ } from '@/pages/purity/rules';

/** Grams in one ounce: the weight type marked as the ounce in Setup, else the troy ounce. */
export function useOunceGrams() {
  const q = useQuery({ queryKey: ['weight-types', 'active'], queryFn: async () => (await api('/weight-types?status=active&page_size=200')).data, staleTime: 60_000 });
  const mark = (q.data ?? []).find((w) => w.is_ounce);
  return mark ? Number(mark.weight_g) : OZ;
}
