import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';

// Shared pieces for the setup screens. Forms come in three containers with the same props:
// FormDialog (pop-up, short forms), FormPage (full page, long forms) and FormSheet (side panel).

export function PageHeader({ title, subtitle, action }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {action && <div className="[&_a]:h-10 [&_button]:h-10">{action}</div>}
    </div>
  );
}

/** Stitch filter bar: search and dropdowns together in one white card, 40px controls. */
export function FilterBar({ children, className }) {
  return (
    <div className={cn('flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-sm sm:flex-row sm:flex-wrap sm:items-center [&_[data-slot=input]]:h-10 [&_[data-slot=select-trigger]]:h-10!', className)}>
      {children}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, className }) {
  return (
    <div className={cn('relative w-full sm:max-w-sm', className)}>
      <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" className="pl-9" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function ActiveBadge({ active }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', active ? 'bg-info-soft text-info' : 'bg-success-soft text-muted-foreground')}>
      {active ? t('setup.active') : t('setup.inactive')}
    </Badge>
  );
}

/**
 * A list as a table (tablet and desktop) or as cards (phone), as in the Stitch phone designs.
 * columns: [{ key, label, render(row), className, tablet: false (desktop only), phone: false
 * (not on the card), title: true (card title; default the first column) }]. `status` sits beside
 * the card title.
 */
function Cards({ columns, rows, onRowClick, rowLabel }) {
  const shown = columns.filter((c) => c.phone !== false);
  const title = shown.find((c) => c.title) ?? shown[0];
  const rest = shown.filter((c) => c !== title);
  const status = rest.find((c) => c.key === 'status');
  const body = rest.filter((c) => c !== status);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.id}>
          <article
            tabIndex={onRowClick ? 0 : undefined}
            aria-label={rowLabel?.(r)}
            className={cn('space-y-3 rounded-lg border bg-card p-4 shadow-sm', onRowClick && 'cursor-pointer active:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}
            onClick={onRowClick && (() => onRowClick(r))}
            onKeyDown={onRowClick && ((e) => e.key === 'Enter' && onRowClick(r))}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 font-medium">{title.render(r)}</div>
              {status && <div className="shrink-0">{status.render(r)}</div>}
            </div>
            {body.length > 0 && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {body.map((c) => (
                  <div key={c.key} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{c.label}</dt>
                    <dd className="break-words">{c.render(r)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </article>
        </li>
      ))}
    </ul>
  );
}

export function Table({ columns, rows, loading, empty, onRowClick, rowLabel }) {
  const phone = usePhone();
  if (loading) {
    return (
      <div className="space-y-2 rounded-lg border bg-card p-4">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  }
  if (phone && rows.length) return <Cards columns={columns} rows={rows} onRowClick={onRowClick} rowLabel={rowLabel} />;
  // tablet: false hides a column below lg; wide: false hides it below 2xl (1536px). Tables of more than 8 columns
  // use tighter cells (as the Stitch invoice and payment lists do), so they fit without scrolling sideways.
  const hide = (c) => (c.wide === false ? 'hidden 2xl:table-cell' : c.tablet === false ? 'hidden lg:table-cell' : '');
  const dense = columns.length > 8;
  const th = dense ? 'px-2.5 py-2.5' : 'px-4 py-2.5';
  const td = dense ? 'px-2.5 py-2.5' : 'px-4 py-3';
  // Stitch rows stay on one line; a column can allow wrapping with `wrap: true`.
  const nowrap = (c) => (c.wrap ? '' : 'whitespace-nowrap');
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
      {rows.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={cn(th, 'font-medium', hide(c), c.className)}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr
                  key={r.id}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={rowLabel?.(r)}
                  className={cn(onRowClick && 'cursor-pointer hover:bg-muted/30 focus-visible:bg-muted/30 focus-visible:outline-none')}
                  onClick={onRowClick && (() => onRowClick(r))}
                  onKeyDown={onRowClick && ((e) => e.key === 'Enter' && onRowClick(r))}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={cn(td, nowrap(c), hide(c), c.className)}>
                      {c.render(r)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Right-hand panel with a form; `readOnly` hides Save. */
export function FormSheet({ open, title, description, onClose, onSubmit, saving, readOnly, saveLabel, extra, children }) {
  const { t } = useTranslation();
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-[520px]">
        <form noValidate onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
          <SheetHeader className="border-b px-6 py-4">
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription className={description ? '' : 'sr-only'}>{description ?? title}</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 [&_[data-slot=input]]:h-10 [&_[data-slot=select-trigger]]:h-10!">{children}</div>
          <SheetFooter className="flex-row items-center justify-end gap-3 border-t px-6 py-4">
            {extra && <div className="mr-auto">{extra}</div>}
            <Button type="button" variant="outline" size="lg" onClick={onClose}>
              {readOnly ? t('setup.close') : t('setup.cancel')}
            </Button>
            {!readOnly && (
              <Button type="submit" size="lg" disabled={saving}>
                {saveLabel ?? t('setup.save')}
              </Button>
            )}
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** Centred pop-up with a form; scrolls inside when long. Same props as FormSheet. */
export function FormDialog({ open, title, description, onClose, onSubmit, saving, readOnly, saveLabel, extra, wide, children }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn('flex max-h-[90svh] flex-col gap-0 p-0', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        {/* A pop-up's submit must not reach a page form it was opened from (the dialog sits inside it in the React tree). */}
        <form noValidate onSubmit={(e) => (e.stopPropagation(), onSubmit?.(e))} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader className="border-b p-5">
            <DialogTitle className="text-xl">{title}</DialogTitle>
            <DialogDescription className={description ? '' : 'sr-only'}>{description ?? title}</DialogDescription>
          </DialogHeader>
          <div className="flex-1 space-y-5 overflow-y-auto p-5">{children}</div>
          <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center justify-end gap-2 border-t p-4">
            {extra && <div className="mr-auto">{extra}</div>}
            <Button type="button" variant="outline" onClick={onClose}>
              {readOnly ? t('setup.close') : t('setup.cancel')}
            </Button>
            {!readOnly && (
              <Button type="submit" disabled={saving}>
                {saveLabel ?? t('setup.save')}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Full-page form in the invoice / price-fixing style: back link, title, a white card (optional
 * heading, then the fields), and Cancel + Save at the bottom right. `back` is a link; without it
 * the back link calls `onClose`.
 */
export function FormPage({ title, description, back, backLabel, onClose, onSubmit, saving, readOnly, saveLabel, extra, heading, children }) {
  const { t } = useTranslation();
  return (
    <form noValidate onSubmit={onSubmit} data-form-page className="mx-auto w-full max-w-5xl space-y-6">
      <div className="space-y-2">
        {back ? (
          <Link to={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
            <ArrowLeft className="size-4" /> {backLabel}
          </Link>
        ) : (
          <button type="button" onClick={onClose} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
            <ArrowLeft className="size-4" /> {backLabel}
          </button>
        )}
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      <section className="rounded-lg border bg-card shadow-sm">
        {heading && <h2 className="border-b px-5 py-4 text-base font-semibold">{heading}</h2>}
        <div className="space-y-5 p-5">{children}</div>
      </section>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {extra && <div className="mr-auto">{extra}</div>}
        <Button type="button" variant="outline" onClick={onClose}>
          {readOnly ? t('setup.close') : t('setup.cancel')}
        </Button>
        {!readOnly && (
          <Button type="submit" disabled={saving}>
            {saveLabel ?? t('setup.save')}
          </Button>
        )}
      </div>
    </form>
  );
}

/**
 * A full-page form shown in place of its list, for records edited without their own address (the
 * parent keeps it as a child of the page; the list's other blocks hide while it shows). Same props
 * as FormDialog / FormSheet, so a list page only swaps the container.
 */
export function FormScreen({ open, title, backLabel, ...rest }) {
  const { t } = useTranslation();
  if (!open) return null;
  return <FormPage title={title} backLabel={backLabel ?? t('setup.back')} {...rest} />;
}

export function Field({ id, label, error, hint, children, className }) {
  return (
    <div className={cn('space-y-2', className)}>
      <Label htmlFor={id} className="text-xs">{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
