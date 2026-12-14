import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { BatchFields } from './batch';
import { START_BATCH, uploadPhotos, useStockSetup } from './setup';
import { batchErrors, clean, openingItem, rowErrors, tagsUrl, todaysPrice } from './rules';

// Add one tagged piece (Stitch "MOD Gold — Add jewellery piece"), a pop-up: what it is, weights,
// cost, an optional photo and today's price as you type. "Save and print tag" opens the tag sheet.
// An Inventory Assistant's entry waits for the Inventory Manager (no photo or tag until then).

const START_ROW = { tag: '', design: '', description: '', gross: '', net: '', cost: '' };

export function AddOneDialog({ onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [b, setB] = useState(START_BATCH);
  const [r, setR] = useState(START_ROW);
  const [photo, setPhoto] = useState(null);
  const [errors, setErrors] = useState({});
  const setup = useStockSetup(b.location_id);
  const cats = setup.categories.filter((c) => c.tracking_type === 'tagged');
  const setup1 = { ...setup, categories: cats };
  const cat = cats.find((c) => String(c.id) === b.category_id);
  const setRow = (k) => (e) => setR((o) => ({ ...o, [k]: e.target.value }));
  const making = b.making_type === 'category' ? {} : { making_charge_type: b.making_type, making_charge_value: clean(b.making_value) || null };
  const price = b.purity_name && clean(r.net) ? todaysPrice({ metal: b.metal, purity_name: b.purity_name.trim().toUpperCase(), net_weight_g: clean(r.net), quantity: 1, ...making }, setup.rates, cat) : null;
  const save = useMutation({
    meta: { silent: true },
    mutationFn: async ({ print }) => {
      const res = await api('/jewellery/stock/opening', { method: 'POST', body: { ...(setup.allOffices && { location_id: Number(b.location_id) }), items: [openingItem(b, r, true)] } });
      const stock = res.data.stock;
      if (photo && stock[0]) await uploadPhotos([[stock[0].id, photo]]);
      return { ...res.data, print };
    },
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ['jstock'] });
      if (d.pending) toast.success(t('jstock.sentForApproval'));
      else toast.success(t('jstock.added1', { tag: d.stock[0].tag_no }));
      if (d.print && !d.pending) navigate(tagsUrl(d.stock.map((s) => s.id)));
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = (print) => (e) => {
    e?.preventDefault();
    const fe = { ...batchErrors(b), ...rowErrors(r, true) };
    if (setup.allOffices && !b.location_id) fe.location_id = 'required';
    setErrors(fe);
    if (!Object.keys(fe).length) save.mutate({ print });
  };
  const err = (k) => (errors[k] ? t(`jstock.err.${errors[k]}`) : undefined);
  return (
    <FormDialog
      open
      wide
      title={t('jstock.addOne')}
      description={t('jstock.addOneDesc')}
      onClose={onClose}
      onSubmit={submit(false)}
      saving={save.isPending}
      saveLabel={t('jstock.save')}
      extra={
        <Button type="button" variant="outline" disabled={save.isPending} onClick={submit(true)}>
          <Printer /> {t('jstock.saveAndPrint')}
        </Button>
      }
    >
      <BatchFields b={b} set={(p) => setB((o) => ({ ...o, ...p }))} errors={errors} setup={setup1} prefix="one" />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="one_tag" label={t('jstock.tag')} error={err('tag')} hint={t('jstock.tagAuto')}>
          <Input id="one_tag" value={r.tag} onChange={setRow('tag')} />
        </Field>
        <Field id="one_design" label={t('jstock.design')}>
          <Input id="one_design" value={r.design} onChange={setRow('design')} />
        </Field>
        <Field id="one_cost" label={t('jstock.costIn', { cur: setup.rates?.currency_code ?? '' })} error={err('cost')}>
          <Input id="one_cost" inputMode="decimal" value={r.cost} onChange={setRow('cost')} />
        </Field>
        <Field id="one_gross" label={t('jstock.gross')} error={err('gross')} hint={t('jstock.grossHint')}>
          <Input id="one_gross" inputMode="decimal" value={r.gross} onChange={setRow('gross')} />
        </Field>
        <Field id="one_net" label={t('jstock.net')} error={err('net')}>
          <Input id="one_net" inputMode="decimal" value={r.net} onChange={setRow('net')} />
        </Field>
        <Field id="one_photo" label={t('jstock.photo')}>
          <Input id="one_photo" type="file" accept="image/jpeg,image/png" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
        </Field>
      </div>
      <Field id="one_desc" label={t('jstock.description')}>
        <Textarea id="one_desc" value={r.description} onChange={setRow('description')} />
      </Field>
      <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3 text-sm">
        <span className="text-muted-foreground">{t('jstock.priceToday')}</span>
        <output aria-label={t('jstock.priceToday')} className="font-semibold tabular-nums">
          {price ? money(price.amount, price.currency) : '—'}
        </output>
      </div>
    </FormDialog>
  );
}
