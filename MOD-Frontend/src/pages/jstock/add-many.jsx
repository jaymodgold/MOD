import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Plus, Printer, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { BatchFields } from './batch';
import { START_BATCH, uploadPhotos, useStockSetup } from './setup';
import { batchErrors, clean, openingItem, rowErrors, tagsUrl } from './rules';

// Add many (Stitch "MOD Gold — Add many pieces"), a page: batch values shared by every row, then
// one row per tagged piece (tag automatic unless typed, design, gross, net, cost, photo) or, for a
// weight category, rows of weight (pieces, gross, net, cost) added to the office's lot. Saved
// together as opening stock; "Save and print all tags" opens the tag sheet for the new pieces.

const row = () => ({ key: Math.random().toString(36).slice(2), tag: '', design: '', gross: '', net: '', cost: '', quantity: '', photo: null });

export default function AddManyPieces() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [b, setB] = useState(START_BATCH);
  const [rows, setRows] = useState(() => [row(), row(), row()]);
  const [errors, setErrors] = useState({ batch: {}, rows: {} });
  const setup = useStockSetup(b.location_id);
  const cat = setup.categories.find((c) => String(c.id) === b.category_id);
  const tagged = cat?.tracking_type !== 'weight';
  const filled = (r) => [r.tag, r.design, r.gross, r.net, r.cost, r.quantity].some((v) => String(v).trim()) || r.photo;
  const used = rows.filter(filled);
  const sum = (k) => used.reduce((a, r) => a + (Number(clean(r[k])) || 0), 0);
  const setRow = (key, k) => (e) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [k]: k === 'photo' ? (e.target.files?.[0] ?? null) : e.target.value } : r)));
  const save = useMutation({
    meta: { silent: true },
    mutationFn: async ({ print }) => {
      const res = await api('/jewellery/stock/opening', { method: 'POST', body: { ...(setup.allOffices && { location_id: Number(b.location_id) }), items: used.map((r) => openingItem(b, r, tagged)) } });
      const stock = res.data.stock;
      if (tagged && !res.data.pending) await uploadPhotos(used.map((r, i) => [stock[i]?.id, r.photo]).filter(([id, f]) => id && f));
      return { ...res.data, print };
    },
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ['jstock'] });
      if (d.pending) toast.success(t('jstock.sentForApproval'));
      else toast.success(t('jstock.addedMany', { count: used.length }));
      navigate(d.print && !d.pending && tagged ? tagsUrl(d.stock.map((s) => s.id)) : `/jewellery/stock${tagged ? '' : '?tab=weight'}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = (print) => (e) => {
    e?.preventDefault();
    const be = batchErrors(b);
    if (setup.allOffices && !b.location_id) be.location_id = 'required';
    const re = {};
    used.forEach((r) => {
      const x = rowErrors(r, tagged);
      if (Object.keys(x).length) re[r.key] = x;
    });
    if (!used.length) be.rows = 'noRows';
    setErrors({ batch: be, rows: re });
    if (!Object.keys(be).length && !Object.keys(re).length) save.mutate({ print });
  };
  const cell = (r, k, label, opts = {}) => {
    const err = errors.rows[r.key]?.[k];
    return (
      <td key={k} className="px-2 py-1.5">
        <Input aria-label={label} aria-invalid={!!err} title={err ? t(`jstock.err.${err}`) : undefined} className={cn('h-8', opts.right && 'text-right tabular-nums')} inputMode={opts.mode} value={r[k]} onChange={setRow(r.key, k)} placeholder={opts.placeholder} />
      </td>
    );
  };
  const cols = tagged
    ? [['tag', t('jstock.tagAutoShort'), { placeholder: t('jstock.auto') }], ['design', t('jstock.design')], ['gross', t('jstock.gross'), { right: true, mode: 'decimal' }], ['net', t('jstock.net'), { right: true, mode: 'decimal' }], ['cost', t('jstock.cost'), { right: true, mode: 'decimal' }]]
    : [['quantity', t('jstock.quantity'), { right: true, mode: 'numeric' }], ['gross', t('jstock.gross'), { right: true, mode: 'decimal' }], ['net', t('jstock.net'), { right: true, mode: 'decimal' }], ['cost', t('jstock.cost'), { right: true, mode: 'decimal' }]];
  const cur = setup.rates?.currency_code;
  return (
    <form noValidate onSubmit={submit(false)} className="space-y-6">
      <div className="space-y-2">
        <Link to="/jewellery/stock" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {t('jstock.back')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('jstock.addMany')}</h1>
        <p className="text-sm text-muted-foreground">{t('jstock.addManyDesc')}</p>
      </div>
      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm" aria-label={t('jstock.batch')}>
        <div>
          <h2 className="text-base font-semibold">{t('jstock.batch')}</h2>
          <p className="text-xs text-muted-foreground">{t('jstock.batchHint')}</p>
        </div>
        <BatchFields b={b} set={(p) => setB((o) => ({ ...o, ...p }))} errors={errors.batch} setup={setup} prefix="many" />
      </section>
      <section className="space-y-3 rounded-lg border bg-card p-5 shadow-sm" aria-label={t(tagged ? 'jstock.piecesTitle' : 'jstock.weightRows')}>
        <div>
          <h2 className="text-base font-semibold">{t(tagged ? 'jstock.piecesTitle' : 'jstock.weightRows')}</h2>
          <p className="text-xs text-muted-foreground">{t(tagged ? 'jstock.piecesHint' : 'jstock.weightHint')}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="px-2 py-2">#</th>
                {cols.map(([k, label]) => (
                  <th key={k} className={cn('px-2 py-2', ['gross', 'net', 'cost', 'quantity'].includes(k) && 'text-right')}>
                    {k === 'cost' && cur ? `${label} (${cur})` : label}
                  </th>
                ))}
                {tagged && <th className="px-2 py-2">{t('jstock.photo')}</th>}
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key} className="border-b last:border-0">
                  <td className="px-2 py-1.5 text-muted-foreground tabular-nums">{i + 1}</td>
                  {cols.map(([k, label, opts]) => cell(r, k, `${label} ${i + 1}`, opts))}
                  {tagged && (
                    <td className="px-2 py-1.5">
                      <Input type="file" accept="image/jpeg,image/png" aria-label={`${t('jstock.photo')} ${i + 1}`} className="h-8 w-44" onChange={setRow(r.key, 'photo')} />
                    </td>
                  )}
                  <td className="px-2 py-1.5 text-right">
                    <Button type="button" variant="ghost" size="icon" aria-label={t('jstock.removeRow', { n: i + 1 })} onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [row()]))}>
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {Object.keys(errors.rows).length > 0 && <p className="text-sm text-destructive">{t('jstock.fixRows')}</p>}
        {errors.batch.rows && <p className="text-sm text-destructive">{t('jstock.err.noRows')}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="outline" size="sm" onClick={() => setRows((rs) => [...rs, row()])}>
            <Plus /> {t('jstock.addRow')}
          </Button>
          <p className="text-sm text-muted-foreground" aria-label={t('jstock.totals')}>
            {t(tagged ? 'jstock.totalPieces' : 'jstock.totalRows', { count: tagged ? used.length : sum('quantity') })} · {t('jstock.gross')} {grams(sum('gross'))} · {t('jstock.net')} {grams(sum('net'))}
            {sum('cost') > 0 && ` · ${t('jstock.cost')} ${money(sum('cost'), cur)}`}
          </p>
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate('/jewellery/stock')}>
          {t('setup.cancel')}
        </Button>
        {tagged && (
          <Button type="button" variant="outline" disabled={save.isPending} onClick={submit(true)}>
            <Printer /> {t('jstock.saveAndPrintAll')}
          </Button>
        )}
        <Button type="submit" disabled={save.isPending}>
          {t('jstock.save')}
        </Button>
      </div>
    </form>
  );
}
