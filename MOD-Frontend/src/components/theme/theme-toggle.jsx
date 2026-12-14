import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useTheme } from './use-theme';

const ORDER = ['system', 'light', 'dark'];
const ICONS = { system: Monitor, light: Sun, dark: Moon };

/** One button that cycles device → light → dark. */
export function ThemeToggle() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const Icon = ICONS[theme];
  const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
  const label = t(`theme.${theme}`);
  return (
    <Button variant="ghost" size="icon" onClick={() => setTheme(next)} title={label} aria-label={label}>
      <Icon />
    </Button>
  );
}
