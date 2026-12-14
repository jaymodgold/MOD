import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';

// Shared by Add one and Add many (B19): empty batch values, the office's lists, photo upload.

export const START_BATCH = { location_id: '', category_id: '', metal: 'gold', purity_name: '', purity_pct: '', making_type: 'category', making_value: '' };

export function useStockSetup(locationId) {
  const { user } = useAuth();
  const allOffices = user?.access?.jewellery?.scope?.type === 'all';
  const office = allOffices ? (locationId ? Number(locationId) : null) : user?.location?.id;
  const categories = useQuery({ queryKey: ['jewellery', 'categories', 'all'], queryFn: async () => (await api('/jewellery/categories?page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const rates = useQuery({ queryKey: ['jewellery', 'rates', 'current', office], queryFn: async () => (await api(`/jewellery/rates/current?location_id=${office}`)).data, enabled: !!office });
  return { allOffices, office, categories: (categories.data ?? []).filter((c) => c.is_active), offices: offices.data ?? [], rates: rates.data };
}

/** Uploads the picked photo of each saved record (stock id → File). */
export async function uploadPhotos(pairs) {
  for (const [id, file] of pairs) {
    const body = new FormData();
    body.append('table_name', 'jewellery_stock');
    body.append('record_id', String(id));
    body.append('file', file);
    await api('/attachments', { method: 'POST', body });
  }
}
