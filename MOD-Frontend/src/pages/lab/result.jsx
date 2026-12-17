import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Paperclip, Printer, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { grams, relativeDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field } from '../setup/common';
import { Segmented } from '../rates/chart';
import { previewTest } from '../reception/calc';

// Lab result for one queued piece (Stitch "Lab work queue" right side / "Lab result (phone)").
// Reports are never edited: a retest is a new report. Empty values show in grey what the server
// will work out; the difference from the office test uses those values too.

const W3 = /^\d+(\.\d{1,3})?$/;
const D4 = /^\d+(\.\d{1,4})?$/;
const RESULT = [
  ['gross_weight_g', W3],
  ['net_weight_g', W3],
  ['water_weight_g', W3],
  ['density', D4],
  ['purity_pct', W3],
  ['karat', W3],
  ['fine_weight_g', W3],
];
const OTHER = ['silver_pct', 'copper_pct', 'other_metals_pct'];
const blank = { test_method: 'fire_assay', external_lab_name: '', remarks: '', ...Object.fromEntries([...RESULT.map(([k]) => k), ...OTHER].map((k) => [k, ''])) };
const num = (v) => (v === '' || v == null ? null : Number(v));
const orNull = (v) => (v === '' || v == null ? null : v);
const signed = (v, digits) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}`;

/** Preview of the lab values the server will work out (same rules as the office test). */
function labPreview(metal, v) {
  const asLab = Object.fromEntries(RESULT.map(([k]) => [`lab_${k}`, v[k]]));
  return Object.fromEntries(Object.entries(previewTest(metal, asLab, 'lab', { cut: true })).map(([k, x]) => [k.slice(4), x]));
}

function Summary({ title, gross, purity, fine }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg border bg-info/5 p-4">
      <p className="mb-2 text-sm text-muted-foreground">{title}</p>
      <dl className="grid grid-cols-3 gap-2 text-sm">
        {[
          ['lab.grossG', gross == null ? '—' : grams(gross)],
          ['lab.purityPct', purity == null ? '—' : `${Number(purity).toFixed(2)}%`],
          ['lab.fineG', fine == null ? '—' : grams(fine)],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{t(k)}</dt>
            <dd className="text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Render with `key={piece.id}` so each piece starts with an empty form. */
export function ResultForm({ piece, onBack, onSaved, canEdit }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fileInput = useRef(null);
  const [files, setFiles] = useState([]);
  const metal = piece.reception.metal;
  const { register, control, handleSubmit, setError, formState: { errors } } = useForm({ defaultValues: blank });
  const values = useWatch({ control });

  const calc = labPreview(metal, values);
  const eff = (k) => num(values[k]) ?? calc[k] ?? null;
  const officePurity = num(piece.office_purity_pct);
  const officeFine = num(piece.office_fine_weight_g);
  const diffs = [
    eff('purity_pct') != null && officePurity != null && `${t('lab.purity')} ${signed(eff('purity_pct') - officePurity, 2)}%`,
    eff('fine_weight_g') != null && officeFine != null && `${t('lab.fine')} ${signed(eff('fine_weight_g') - officeFine, 3)} g`,
  ].filter(Boolean);
  const total = [eff('purity_pct'), ...OTHER.map((k) => num(values[k]))].reduce((a, v) => a + (v ?? 0), 0);

  const save = useMutation({
    meta: { silent: true },
    mutationFn: async (v) => {
      const body = {
        reception_item_id: piece.id,
        test_method: v.test_method,
        external_lab_name: orNull(v.external_lab_name),
        remarks: orNull(v.remarks),
        ...Object.fromEntries([...RESULT.map(([k]) => k), ...OTHER].map((k) => [k, orNull(v[k])])),
      };
      const report = (await api('/bullion/lab/reports', { method: 'POST', body })).data;
      // Files go on the saved report; a failed upload does not undo the report.
      for (const f of files) {
        const form = new FormData();
        form.append('table_name', 'bullion_lab_report');
        form.append('record_id', String(report.id));
        form.append('file', f);
        try {
          await api('/attachments', { method: 'POST', body: form });
        } catch (e) {
          toast.error(t('lab.fileFailed', { name: f.name, message: e.message }));
        }
      }
      return report;
    },
  });

  const submit = (print) =>
    handleSubmit((v) => {
      if (total > 100.001) return setError('purity_pct', { type: 'client', message: t('lab.pctTotal', { total: total.toFixed(3) }) });
      // Opened now, while the click still counts, so the browser does not block it.
      const win = print ? window.open('', '_blank') : null;
      save.mutate(v, {
        onSuccess: (report) => {
          toast.success(t('lab.saved', { no: report.report_no }));
          qc.invalidateQueries({ queryKey: ['lab'] });
          qc.invalidateQueries({ queryKey: ['receptions'] });
          if (win) win.location.href = `/print/bullion/lab/${report.id}`;
          onSaved(report);
        },
        onError: (e) => {
          win?.close();
          if (e.fields?.length) for (const f of e.fields) setError(String(f.path).split('.')[0], { type: 'server', message: f.message });
          else if (e.code === 'PCT_TOTAL' || e.code === 'SILVER_PCT') setError(e.code === 'SILVER_PCT' ? 'silver_pct' : 'purity_pct', { type: 'server', message: e.message });
          else toast.error(e.message);
        },
      });
    });

  const rule = (k, re) => ({
    pattern: { value: re, message: t('reception.badNumber') },
    validate: k === 'purity_pct' ? (v) => !v || Number(v) <= 100 || t('reception.max100') : k === 'karat' ? (v) => !v || Number(v) <= 24 || t('reception.max24') : undefined,
  });
  const others = OTHER.filter((k) => !(metal === 'silver' && k === 'silver_pct'));

  return (
    <form noValidate onSubmit={submit(false)} className="space-y-4">
      {onBack && (
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline lg:hidden">
          <ArrowLeft className="size-4" /> {t('lab.backToQueue')}
        </button>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-5">
        <div className="space-y-1">
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            <Link to={`/bullion/reception/${piece.reception.id}`} className="hover:underline">
              {piece.reception.reception_no}
            </Link>
            <span className="rounded bg-success-soft px-2 py-0.5 text-[11px] font-medium text-foreground">{t('lab.pieceN', { n: piece.line_no })}</span>
            <span className="rounded border px-2 py-0.5 text-xs font-normal">{t(`reception.itemType.${piece.item_type}`)}</span>
          </h2>
          <p className="text-muted-foreground">
            {piece.reception.party.name}
            {piece.description ? ` · ${piece.description}` : ''}
            {piece.report_count > 0 && ` · ${t('lab.retest', { count: piece.report_count })}`}
          </p>
        </div>
        <div className="text-right text-sm">
          <p className="text-muted-foreground">{t('lab.received')}</p>
          <p className="font-medium">{relativeDateTime(piece.reception.received_at)}</p>
        </div>
      </div>
      <div className="grid gap-3 rounded-lg border bg-card p-5 sm:grid-cols-2">
        <Summary title={t('bars.agreed')} gross={piece.declared_gross_weight_g} purity={piece.declared_purity_pct} fine={piece.declared_fine_weight_g} />
        {piece.office_gross_weight_g != null && (
          <Summary title={t('reception.side.office')} gross={piece.office_gross_weight_g} purity={piece.office_purity_pct} fine={piece.office_fine_weight_g} />
        )}
      </div>

      <fieldset disabled={!canEdit || save.isPending} className="space-y-5 rounded-lg border bg-card p-5">
        <h3 className="text-lg font-semibold">{t('lab.result')}</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="test_method" label={t('reception.testMethod')}>
            <Controller
              name="test_method"
              control={control}
              render={({ field }) => (
                <Segmented label={t('reception.testMethod')} value={field.value} onChange={field.onChange} options={['fire_assay', 'xrf', 'density'].map((v) => ({ value: v, label: t(`reception.method.${v}`) }))} />
              )}
            />
          </Field>
          <Field id="external_lab_name" label={t('lab.externalLab')}>
            <Input id="external_lab_name" placeholder={t('lab.externalHint')} {...register('external_lab_name')} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {RESULT.map(([k, re]) => (
            <Field key={k} id={k} label={t(`lab.f.${k}`)} error={errors[k]?.message}>
              <Input id={k} inputMode="decimal" className="tabular-nums" placeholder={calc[k] != null ? String(calc[k]) : ''} aria-invalid={!!errors[k]} {...register(k, rule(k, re))} />
            </Field>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-4">
          {others.map((k) => (
            <Field key={k} id={k} label={t(`lab.f.${k}`)} error={errors[k]?.message}>
              <Input id={k} inputMode="decimal" className="tabular-nums" aria-invalid={!!errors[k]} {...register(k, { pattern: { value: W3, message: t('reception.badNumber') }, validate: (v) => !v || Number(v) <= 100 || t('reception.max100') })} />
            </Field>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{metal === 'silver' ? t('lab.silverNote') : t('reception.workedOut')}</p>

        <div className="space-y-2">
          <p className="text-sm font-medium">{t('lab.reportFile')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
              <Paperclip /> {t('lab.addFile')}
            </Button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png"
              className="sr-only"
              aria-label={t('files.choose')}
              onChange={(e) => (setFiles((f) => [...f, ...e.target.files]), (e.target.value = ''))}
            />
            {files.map((f, i) => (
              <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
                {f.name}
                <button type="button" aria-label={t('files.remove', { name: f.name })} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <span className="text-xs text-muted-foreground">{t('files.types', { mb: 10 })}</span>
          </div>
        </div>
        <Field id="remarks" label={t('reception.remarks')}>
          <Textarea id="remarks" rows={2} placeholder={t('lab.remarksHint')} {...register('remarks')} />
        </Field>
      </fieldset>

      <div className="space-y-4 rounded-lg border bg-card p-5">
        <p className={cn('flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-info/5 px-4 py-3 text-sm', diffs.length ? 'text-foreground' : 'text-muted-foreground')}>
          <span>{t('lab.diff')}</span>
          <span className="font-semibold tabular-nums">{diffs.length ? diffs.join(', ') : '—'}</span>
        </p>
        {canEdit && (
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="submit" variant="outline" disabled={save.isPending}>
              {t('lab.save')}
            </Button>
            <Button type="button" disabled={save.isPending} onClick={submit(true)}>
              <Printer /> {t('lab.saveAndPrint')}
            </Button>
          </div>
        )}
      </div>
    </form>
  );
}
