import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, ClipboardPaste } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { grams } from '@/lib/format';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';
import { purityToKarat } from './calc';
import { n, newBar, pure } from './bar-rows';
import { PasteBarsDialog } from './paste-dialog';
import { StatusBadge } from './parts';

// Bars of a reception, as in the Gold Settlement Ledger: Barre 1, 2, 3… with the weight and the
// agreed carat; purity = carat ÷ 24 and pure weight = weight × purity are worked out. Lab results
// come later from the lab. (Office test, sampling and density fields stay unused.)

function Totals({ rows, colSpan = 1 }) {
  const { t } = useTranslation();
  const w = rows.reduce((a, r) => a + (n(r.weight) ?? 0), 0);
  const p = rows.reduce((a, r) => a + (pure(r.weight, r.karat) ?? 0), 0);
  return (
    <tr className="border-t bg-muted/30 font-medium">
      <td className="px-3 py-2" colSpan={colSpan}>
        {t('bars.total', { count: rows.length })}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{grams(w)}</td>
      <td />
      <td className="px-3 py-2 text-right tabular-nums">{grams(p)}</td>
    </tr>
  );
}

/** Editable bars: type weight and carat row by row; Enter on the last carat adds a bar. */
/** With `title` the editor is a card as in Stitch ("Pieces"): title and the Add / Paste buttons in its header. */
export function BarsEditor({ rows, onChange, defaultKarat, errors = {}, title }) {
  const { t } = useTranslation();
  // Changing a weight drops the density and water weight read from an image (they belonged to the old weight); a hand edit clears the check mark.
  const set = (key, field, value) => onChange(rows.map((r) => (r.key === key ? { ...r, [field]: value, check: false, ...(field === 'weight' && { water: '', density: '' }) } : r)));
  const add = () => onChange([...rows, newBar(defaultKarat)]);
  const remove = (key) => onChange(rows.filter((r) => r.key !== key));
  const [pasting, setPasting] = useState(false);
  // Pasted bars replace empty new rows (the blank first bar), then follow the others.
  const addPasted = (bars) => onChange([...rows.filter((r) => r.id || r.weight), ...bars]);
  const cell = (r, field, i) => {
    const err = errors[r.key]?.[field];
    return (
      <>
        <Input
          aria-label={`${t(`bars.${field}`)} ${t('bars.ref', { n: i + 1 })}`}
          inputMode="decimal"
          className="h-8 text-right tabular-nums"
          value={r[field]}
          disabled={r.locked}
          aria-invalid={!!err}
          onChange={(e) => set(r.key, field, e.target.value.replace(',', '.'))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && field === 'karat' && i === rows.length - 1) {
              e.preventDefault();
              add();
            }
          }}
        />
        {err && <p className="mt-1 text-xs text-destructive">{err}</p>}
      </>
    );
  };
  const buttons = (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={add}>
        <Plus /> {t('bars.add')}
      </Button>
      <Button type="button" variant="outline" onClick={() => setPasting(true)}>
        <ClipboardPaste /> {t('bars.paste')}
      </Button>
    </div>
  );
  return (
    <div className={title ? 'overflow-hidden rounded-lg border bg-card shadow-sm' : 'space-y-3'}>
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <h2 className="text-base font-semibold">{title}</h2>
          {buttons}
        </div>
      )}
      <div className={title ? 'overflow-x-auto border-t' : 'overflow-x-auto rounded-lg border bg-card'}>
        <table className="w-full text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
              <th className="px-3 py-2 text-right font-medium">{t('bars.weight')}</th>
              <th className="px-3 py-2 text-right font-medium">{t('bars.karat')}</th>
              <th className="px-3 py-2 text-right font-medium">{t('bars.pure')}</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r, i) => {
              const p = pure(r.weight, r.karat);
              return (
                <tr key={r.key} className={r.check ? 'bg-amber-500/10 align-top' : 'align-top'}>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {t('bars.ref', { n: i + 1 })}
                    {r.check && (
                      <span className="ml-1 text-amber-700" role="img" aria-label={t('aiRead.check')} title={typeof r.check === 'string' ? r.check : t('aiRead.check')}>
                        ⚠
                      </span>
                    )}
                  </td>
                  <td className="w-36 px-2 py-1.5">{cell(r, 'weight', i)}</td>
                  <td className="w-28 px-2 py-1.5">{cell(r, 'karat', i)}</td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap text-muted-foreground tabular-nums">{p == null ? '—' : grams(p)}</td>
                  <td className="px-1 py-1 text-right">
                    {!r.locked && !r.tested && (
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('bars.remove', { n: i + 1 })} onClick={() => remove(r.key)}>
                        <Trash2 />
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  {t('bars.none')}
                </td>
              </tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <Totals rows={rows} />
            </tfoot>
          )}
        </table>
      </div>
      {!title && buttons}
      {pasting && <PasteBarsDialog defaultKarat={defaultKarat} onAdd={addPasted} onClose={() => setPasting(false)} />}
    </div>
  );
}

/** After a retest, which lab report counts for this bar (default: the latest). */
function ReportChoice({ item, onChange }) {
  const { t } = useTranslation();
  const reports = item.lab_reports ?? [];
  const label = (r) => `${r.lab?.name ?? r.report_no}${r.purity_pct == null ? '' : ` · ${purityToKarat(Number(r.purity_pct))} K`}`;
  if (reports.length < 2) return null;
  if (!onChange) return <span className="text-xs text-muted-foreground">{label(item.latest_lab)}</span>;
  return (
    <Select value={String(item.latest_lab?.id ?? '')} onValueChange={(v) => v && Number(v) !== item.latest_lab?.id && onChange(item, Number(v))}>
      <SelectTrigger size="sm" className="h-8 w-full min-w-40" aria-label={t('bars.reportUsed', { n: item.line_no })}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {reports.map((r) => (
          <SelectItem key={r.id} value={String(r.id)}>
            {label(r)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Saved bars (read-only): agreed carat → lab carat, status; optional checkboxes; after a retest, the report that counts. */
export function BarsTable({ items, select, onCounting }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const rows = items.map((i, x) => ({
    ...i,
    n: i.line_no ?? x + 1,
    weight: i.declared_gross_weight_g,
    karat: i.declared_karat,
    pure: i.declared_fine_weight_g,
    lab: i.latest_lab?.purity_pct != null ? purityToKarat(Number(i.latest_lab.purity_pct)) : null,
  }));
  const check = (r) =>
    select && (
      <Checkbox
        aria-label={t('bars.select', { n: r.n })}
        disabled={!select.can(r)}
        checked={select.ids.includes(r.id)}
        onCheckedChange={(on) => select.onChange(on ? [...select.ids, r.id] : select.ids.filter((x) => x !== r.id))}
      />
    );
  const k = (v) => (v == null ? '—' : `${Number(v)} K`);
  const retested = items.some((i) => (i.lab_reports?.length ?? 0) > 1);
  if (phone) {
    return (
      <ul className="divide-y rounded-lg border bg-card">
        {rows.map((r) => (
          <li key={r.id} className="flex gap-3 p-4">
            {check(r)}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{t('bars.ref', { n: r.n })}</p>
                <StatusBadge status={r.status} />
              </div>
              <p className="text-sm tabular-nums">
                {grams(r.weight)} g · {k(r.karat)}
                {r.lab != null && ` → ${k(r.lab)}`} · {t('bars.pureShort')} {grams(r.pure)} g
              </p>
              <ReportChoice item={r} onChange={onCounting} />
            </div>
          </li>
        ))}
      </ul>
    );
  }
  const num = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-xs text-muted-foreground">
          <tr>
            {select && <th className="w-10 px-3 py-2" />}
            <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('bars.weight')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('bars.karatCol')}</th>
            <th className="px-3 py-2 text-right font-medium">{t('bars.pure')}</th>
            {retested && <th className="px-3 py-2 font-medium">{t('bars.reportUsedCol')}</th>}
            <th className="px-3 py-2 font-medium">{t('setup.status')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.id}>
              {select && <td className="px-3 py-2">{check(r)}</td>}
              <td className="px-3 py-2 whitespace-nowrap">{t('bars.ref', { n: r.n })}</td>
              <td className={num}>{grams(r.weight)}</td>
              <td className={num}>
                {k(r.karat)}
                {r.lab != null && <span className={cn('ml-1', 'text-foreground')}>→ {k(r.lab)}</span>}
              </td>
              <td className={num}>{r.pure == null ? '—' : grams(r.pure)}</td>
              {retested && (
                <td className="px-3 py-1.5">
                  <ReportChoice item={r} onChange={onCounting} />
                </td>
              )}
              <td className="px-3 py-2">
                <StatusBadge status={r.status} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <Totals rows={rows.map((r) => ({ weight: r.weight, karat: r.karat }))} colSpan={select ? 2 : 1} />
        </tfoot>
      </table>
    </div>
  );
}
