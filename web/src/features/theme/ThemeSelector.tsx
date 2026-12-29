import { useTheme, type ThemeMode } from './ThemeProvider';

const OPTIONS: { mode: ThemeMode; label: string }[] = [
  { mode: 'light', label: 'Light' },
  { mode: 'dark', label: 'Dark' },
  { mode: 'system', label: 'System' },
];

export function ThemeSelector() {
  const { mode, setMode } = useTheme();

  return (
    <div className="px-2 pb-3">
      <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-(--text-muted)">
        Appearance
      </div>
      <div
        role="group"
        aria-label="Color theme"
        className="grid grid-cols-3 gap-1 rounded-lg bg-(--surface-2) p-1"
      >
        {OPTIONS.map((option) => {
          const selected = mode === option.mode;
          return (
            <button
              key={option.mode}
              type="button"
              aria-pressed={selected}
              onClick={() => setMode(option.mode)}
              className={`rounded-md px-1 py-1.5 text-xs font-medium transition-colors ${
                selected
                  ? 'bg-(--surface-3) text-(--text-primary) shadow-sm'
                  : 'text-(--text-muted) hover:text-(--text-primary)'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
