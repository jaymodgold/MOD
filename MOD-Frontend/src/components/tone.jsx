import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Soft chips as in the Stitch lists. Stitch has no green or violet: done is neutral blue-grey,
// waiting is gold, problems are red, kinds are blue-grey tints.
const TONES = {
  blue: 'bg-info-soft text-info',
  violet: 'bg-secondary text-secondary-foreground',
  amber: 'bg-warning-soft text-warning',
  green: 'bg-success-soft text-success',
  red: 'bg-destructive-soft text-destructive-soft-foreground',
  grey: 'bg-muted text-muted-foreground',
};

export function Tone({ tone = 'grey', className, children }) {
  return (
    <Badge variant="outline" className={cn('border-transparent font-normal', TONES[tone], className)}>
      {children}
    </Badge>
  );
}
