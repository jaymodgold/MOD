import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { Field, FormDialog } from '../setup/common';
import { BarsEditor } from '../reception/bars';
import { checkBars, newBar } from '../reception/bar-rows';
import { ImageReadDialog } from '../reception/image-read-dialog';

// "New reception" on a purchase invoice (like the reception page): bar rows (weight and carat, paste rows,
// Create from image). "Create reception" makes the reception at once, attaches the files and brings its
// bars onto the invoice, which can then be saved as usual. The reception stays even if the invoice is not saved.

export function NewReceptionDialog({ party, metal, officeId, allOffices, onClose, onCreated }) {
  const { t } = useTranslation();
  const [agreed, setAgreed] = useState('');
  const [bars, setBars] = useState([newBar('')]);
  const [errors, setErrors] = useState({});
  const [files, setFiles] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [reading, setReading] = useState(false);

  const create = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      const rec = (
        await api('/bullion/invoices/receptions', {
          method: 'POST',
          body: { ...(allOffices && { location_id: Number(officeId) }), metal, party_id: Number(party.id), bars: bars.map((r) => ({ weight_g: r.weight, karat: r.karat })) },
        })
      ).data;
      for (const f of files) {
        const body = new FormData();
        body.append('table_name', 'bullion_reception');
        body.append('record_id', String(rec.id));
        body.append('file', f);
        await api('/attachments', { method: 'POST', body }).catch(() => toast.error(t('reception.fileFailed', { name: f.name })));
      }
      // The bars as the invoice picker knows them.
      const open = (await api(`/bullion/invoices/open-bars?party_id=${party.id}&metal=${metal}&location_id=${officeId}`)).data;
      return { rec, group: open.find((g) => g.id === rec.id) };
    },
    onSuccess: ({ rec, group }) => {
      toast.success(t('invoices.receptionMade', { no: rec.reception_no, count: group?.bars.length ?? 0 }));
      if (group) onCreated({ rec, group, warnings });
      else onClose();
    },
    onError: (e) => {
      if (e.fields?.length) setErrors({ form: e.message });
      toast.error(e.message);
    },
  });

  const submit = (e) => {
    e.preventDefault();
    const errs = checkBars(bars, t);
    // The price needs a purity: every bar of an invoice needs its agreed carat.
    for (const r of bars) if (!r.karat) errs[r.key] = { ...errs[r.key], karat: t('signIn.required') };
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error(t('bars.fix'));
    create.mutate();
  };

  const applyDraft = (d, sent) => {
    setBars(d.pieces.map((p) => ({ ...newBar(agreed), weight: p.weight ?? '', karat: p.karat ?? agreed, check: p.uncertain })));
    setErrors({});
    setFiles((f) => [...f, ...sent]);
    setWarnings(d.warnings);
    setReading(false);
  };

  return (
    <>
      <FormDialog
        open
        wide
        title={t('invoices.newReception')}
        description={t('invoices.newReceptionText', { name: party.name })}
        onClose={onClose}
        saving={create.isPending}
        saveLabel={t('invoices.createReception')}
        onSubmit={submit}
        extra={
          <Button type="button" variant="outline" onClick={() => setReading(true)}>
            <Sparkles /> {t('aiRead.button')}
          </Button>
        }
      >
        <Field id="nr_agreed" label={t('bars.agreed')} hint={t('bars.agreedHint')}>
          <Input
            id="nr_agreed"
            inputMode="decimal"
            className="w-40"
            value={agreed}
            onChange={(e) => {
              const v = e.target.value.replace(',', '.');
              setBars((rows) => rows.map((r) => (!r.karat || r.karat === agreed ? { ...r, karat: v } : r)));
              setAgreed(v);
            }}
          />
        </Field>
        <BarsEditor title={t('bars.title')} rows={bars} onChange={setBars} defaultKarat={agreed} errors={errors} />
        {warnings.length > 0 && (
          <ul role="status" className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            {warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        )}
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
                {f.name}
                <button type="button" aria-label={t('files.remove', { name: f.name })} onClick={() => setFiles(files.filter((_, k) => k !== i))}>
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {errors.form && (
          <p role="alert" className="text-sm text-destructive">
            {errors.form}
          </p>
        )}
      </FormDialog>
      {reading && <ImageReadDialog onApply={applyDraft} onClose={() => setReading(false)} />}
    </>
  );
}
