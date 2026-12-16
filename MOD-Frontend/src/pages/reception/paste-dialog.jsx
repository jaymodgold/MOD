import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Textarea } from '@/components/ui/textarea';
import { grams } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { newBar, pure } from './bar-rows';
import { parseSlip } from './paste';

// "Paste rows" on the reception bars (B14): lines from Excel or the scale printout become bars.
// The preview shows every line read; lines with a problem are listed and not added.

export function PasteBarsDialog({ defaultKarat, onAdd, onClose }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const fixed = !!defaultKarat; // one purity for the whole reception: no carat per line
  const { rows } = parseSlip(text, defaultKarat, fixed);
  const good = rows.filter((r) => !r.error);
  const bad = rows.length - good.length;
  const submit = (e) => {
    e.preventDefault();
    if (!good.length) return;
    onAdd(good.map((r) => ({ ...newBar(r.karat), weight: r.weight })));
    onClose();
  };
  return (
    <FormDialog open wide title={t('bars.pasteTitle')} description={t('bars.pasteText')} onClose={onClose} saving={!good.length} saveLabel={t('bars.pasteAdd', { count: good.length })} onSubmit={submit}>
      <Field id="slip" label={t('bars.pasteLabel')} hint={defaultKarat ? t('bars.pasteFixed', { k: Number(defaultKarat) }) : undefined}>
        <Textarea id="slip" rows={8} className="font-mono text-sm" placeholder={'1000,50\t22\n999.8\t21.6\n1001,2'} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {rows.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">
            {t('bars.pasteRead', { count: rows.length })}
            {bad > 0 && <span className="text-destructive"> · {t('bars.pasteBad', { count: bad })}</span>}
          </p>
          <div className="max-h-64 overflow-y-auto rounded-lg border">
            <table className="w-full text-sm" aria-label={t('bars.pastePreview')}>
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-1.5 font-medium">{t('bars.pasteLine')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('bars.weight')}</th>
                  {!fixed && <th className="px-3 py-1.5 text-right font-medium">{t('bars.karat')}</th>}
                  <th className="px-3 py-1.5 text-right font-medium">{t('bars.pure')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.line} className={r.error ? 'text-destructive' : ''}>
                    <td className="px-3 py-1.5">{r.line}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{r.weight}</td>
                    {!fixed && <td className="px-3 py-1.5 text-right tabular-nums">{r.karat || '—'}</td>}
                    <td className="px-3 py-1.5 text-right tabular-nums">{r.error ? t(`bars.pasteErr.${r.error}`) : grams(pure(r.weight, r.karat))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </FormDialog>
  );
}
