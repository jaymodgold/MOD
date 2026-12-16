import { Gem } from 'lucide-react';

// Brown logo tile with the gold diamond, as on the Stitch print documents (paper, always light).
export function PaperLogo({ className = '' }) {
  return (
    <span
      aria-hidden
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#271901] text-[#dec29a] ${className}`}
      style={{ printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}
    >
      <Gem className="size-5" strokeWidth={1.5} />
    </span>
  );
}
