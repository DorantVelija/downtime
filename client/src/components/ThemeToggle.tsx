import { useTheme } from '../hooks/useTheme';
import { Icon } from './Icon';

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggle } = useTheme();
  return (
    <button onClick={toggle} aria-label="Toggle dark mode" className={`icon-btn h-8 w-8 ${className}`}>
      <Icon name={theme === 'dark' ? 'light_mode' : 'dark_mode'} size={18} />
    </button>
  );
}
