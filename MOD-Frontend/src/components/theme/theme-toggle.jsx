import { Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useTheme } from './use-theme';

const ORDER = ['system', 'light', 'dark'];

/**
 * One button that cycles device → light → dark. As in Stitch it shows a moon while the screen is
 * light and a sun while it is dark (the label says which setting is on).
 */
export function ThemeToggle() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  const Icon = dark ? Sun : Moon;
  const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
  const label = t(`theme.${theme}`);
  return (
    <Button variant="ghost" size="icon" onClick={() => setTheme(next)} title={label} aria-label={label}>
      <Icon />
    </Button>
  );
}
