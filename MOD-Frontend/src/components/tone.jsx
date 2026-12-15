import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Soft tinted chips as in the Stitch lists (kinds and statuses): blue, violet, amber, green, red, grey.
const TONES = {
  blue: 'bg-info/12 text-info',
  violet: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
  amber: 'bg-warning/15 text-warning',
  green: 'bg-success/15 text-success',
  red: 'bg-destructive/10 text-destructive',
  grey: 'bg-muted text-muted-foreground',
};

export function Tone({ tone = 'grey', className, children }) {
  return (
    <Badge variant="outline" className={cn('border-transparent font-normal', TONES[tone], className)}>
      {children}
    </Badge>
  );
}
