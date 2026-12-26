import type { AskSourceDto } from '../../api/client';

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** "energy_used" as "Energy used". */
export const fieldLabel = (key: string) => {
  const words = key.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function cellText(value: unknown): string {
  if (value == null) return '–';
  if (typeof value === 'number') return value.toLocaleString();
  return String(value);
}

export interface SourceView {
  title: string;
  note: string | null;
  units: string | null;
  /** Single figures, in the order they came. */
  figures: [string, string][];
  tables: { title: string; columns: string[]; rows: string[][] }[];
}

/** A lookup's result laid out to read: everything the model was given, and nothing else. */
export function sourceView(source: AskSourceDto): SourceView {
  const { from, to, note, units, ...rest } = source.result;
  const view: SourceView = {
    title: from && to ? `${source.label}, ${cellText(from)} to ${cellText(to)}` : source.label,
    note: typeof note === 'string' ? note : null,
    units: isRow(units)
      ? Object.entries(units)
          .filter(([, unit]) => unit != null)
          .map(([key, unit]) => `${fieldLabel(key)}: ${cellText(unit)}`)
          .join(' · ')
      : null,
    figures: [],
    tables: [],
  };
  for (const [key, value] of Object.entries(rest)) {
    if (Array.isArray(value)) {
      const rows = value.filter(isRow);
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      view.tables.push({
        title: fieldLabel(key),
        columns: columns.map(fieldLabel),
        rows: rows.map((row) => columns.map((column) => cellText(row[column]))),
      });
    } else if (isRow(value)) {
      for (const [inner, figure] of Object.entries(value)) {
        view.figures.push([`${fieldLabel(key)}: ${inner.replaceAll('_', ' ')}`, cellText(figure)]);
      }
    } else {
      view.figures.push([fieldLabel(key), cellText(value)]);
    }
  }
  return view;
}
