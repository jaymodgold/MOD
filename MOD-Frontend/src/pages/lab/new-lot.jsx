import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { Field, FormDialog } from '../setup/common';

// "New lot" / "Retest" pop-up: pick the lab for the chosen bars and open the lot.
// `pieces` are reception item ids; the office and metal come from the bars. A retest lot goes to
// a lab that has not tested these bars yet (`exclude` lab ids are left out of the list).

export function NewLotDialog({ open, onClose, pieces, metal, locationId, type = 'lot', exclude = [] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [labId, setLabId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState(null);
  const labs = useQuery({ queryKey: ['labs', 'active'], queryFn: async () => (await api('/labs?status=active&page_size=200')).data, enabled: open });
  const choices = (labs.data ?? []).filter((l) => !exclude.includes(l.id));
  const close = () => (setLabId(''), setRemarks(''), setError(null), onClose());
  const create = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      api('/bullion/lab/lots', {
        method: 'POST',
        body: { lot_type: type, lab_id: Number(labId), metal, location_id: locationId, remarks: remarks.trim() || null, items: pieces.map((id) => ({ reception_item_id: id })) },
      }),
    onSuccess: (res) => {
      toast.success(t('lots.created', { no: res.data.lot_no }));
      qc.invalidateQueries({ queryKey: ['lab'] });
      qc.invalidateQueries({ queryKey: ['receptions'] });
      close();
      navigate(`/bullion/lab/lots/${res.data.id}`);
    },
    onError: (e) => setError(e.message),
  });
  return (
    <FormDialog
      open={open}
      title={type === 'retest' ? t('lots.newRetest') : t('lots.new')}
      description={t('lots.forBars', { count: pieces.length })}
      onClose={close}
      saving={create.isPending}
      saveLabel={t('lots.create')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!labId) return setError(t('lots.pickLab'));
        create.mutate();
      }}
    >
      <Field id="lab_id" label={t('lots.lab')} error={error} hint={type === 'retest' ? t('lots.retestHint') : undefined}>
        <Select value={labId || undefined} onValueChange={(v) => v && (setLabId(v), setError(null))}>
          <SelectTrigger id="lab_id" className="w-full" aria-invalid={!!error}>
            <SelectValue placeholder={labs.isPending ? '…' : t('lots.pickLab')} />
          </SelectTrigger>
          <SelectContent position="popper">
            {choices.map((l) => (
              <SelectItem key={l.id} value={String(l.id)}>
                {l.name} ({l.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {labs.isSuccess && !choices.length && <p className="text-sm text-muted-foreground">{t('lots.noLabs')}</p>}
      <Field id="lot_remarks" label={t('reception.remarks')}>
        <Textarea id="lot_remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
