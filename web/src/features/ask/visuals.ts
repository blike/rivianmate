import type { AskSourceDto } from '../../api/client';
import { formatMoney } from '../../lib/charging';
import { clock, longDate, shortDate } from '../../lib/format';
import { fmt } from '../../lib/state';
import { fieldLabel } from './sources';

/**
 * What an answer's lookups look like: figures, charts and records, worked out
 * from the results themselves. The model has no say in it, so what's drawn is
 * always what was looked up, whatever the answer says about it.
 */
export interface Visual {
  title: string;
  /** The dates it covers, and what narrowed it. */
  detail: string | null;
  figures: Figure[];
  /** Ways to chart it; the first suits the question best. */
  views: View[];
  records: RecordRow[];
  kind: 'drive' | 'charge' | null;
  /** What to know when reading it. */
  notes: string[];
}

export interface Figure {
  label: string;
  value: string;
  unit?: string;
}

export interface Series {
  key: string;
  label: string;
}

export interface View {
  id: string;
  label: string;
  unit: string;
  digits: number;
  chart:
    | {
        type: 'periods';
        mark: 'bar' | 'line';
        series: Series[];
        /** In time order, with a row for each period in between. */
        rows: { label: string; values: Record<string, number | null> }[];
      }
    /** Ranked, the top few say most of it; in an order of their own, they're all needed. */
    | { type: 'categories'; ranked: boolean; rows: { label: string; value: number }[] };
}

export interface RecordRow {
  id: number;
  startedAt: string;
  title: string;
  detail: string;
  /** What it's listed for, at the right. */
  value: string;
}

type Row = Record<string, unknown>;

/** As many lookups as are drawn; the rest are in Data used. */
const MAX_VISUALS = 3;
/** More bars than this can't be told apart. */
const MAX_PERIODS = 400;

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** What to show for an answer, in the order it was looked up. */
export function visualsFor(sources: readonly AskSourceDto[], question: string): Visual[] {
  const seen = new Set<string>();
  const visuals = oneEnd(sources, question).flatMap((source) => {
    const same = JSON.stringify(source);
    if (seen.has(same)) return [];
    seen.add(same);
    const visual = visualFor(source, question);
    return visual && (visual.figures.length || visual.views.length || visual.records.length)
      ? [visual]
      : [];
  });
  // A model feels its way first, so the latest are nearest the answer.
  return visuals.filter((v) => !visuals.some((other) => within(v, other))).slice(-MAX_VISUALS);
}

/**
 * Where drives start and where they end are nearly the same places, so of the
 * two for the same drives only one is shown: where they end, unless the
 * question is about setting off.
 */
function oneEnd(sources: readonly AskSourceDto[], question: string): readonly AskSourceDto[] {
  const [kept, dropped] = /\b(from|start\w*|leav\w*|left|depart\w*|set off)\b/i.test(question)
    ? ['start place', 'end place']
    : ['end place', 'start place'];
  const drivesOf = ({ result: r }: AskSourceDto) => JSON.stringify([r.from, r.to, r.only_those]);
  return sources.filter(
    (source) =>
      source.result.grouped_by !== dropped ||
      !sources.some(
        (other) => other.result.grouped_by === kept && drivesOf(other) === drivesOf(source),
      ),
  );
}

/** What a grouping is called in a title, where its own name won't do. */
const GROUPINGS: Readonly<Record<string, string>> = {
  'start place': 'starting place',
  'end place': 'destination',
  'net climb': 'climb',
  'home away': 'home or away',
};

function titleOf({ label, result }: AskSourceDto): string {
  const group = str(result.grouped_by);
  if (!group) return label;
  const what = { 'Drive totals': 'Drives', 'Charging totals': 'Charging' }[label] ?? label;
  return `${what} by ${GROUPINGS[group] ?? group}`;
}

/** Whether every record in a list is in a longer one too. */
function within(list: Visual, other: Visual): boolean {
  if (list.kind == null || list.kind !== other.kind) return false;
  if (list.records.length >= other.records.length) return false;
  const ids = new Set(other.records.map((r) => r.id));
  return list.records.every((r) => ids.has(r.id));
}

function visualFor(source: AskSourceDto, question: string): Visual | null {
  const { result } = source;
  const visual: Visual = {
    title: titleOf(source),
    detail: [rangeText(str(result.from), str(result.to)), str(result.only_those)]
      .filter(Boolean)
      .join(' · '),
    figures: [],
    views: [],
    records: [],
    kind: source.activities?.kind ?? null,
    notes: [],
  };
  const units = isRow(result.units) ? result.units : {};
  if (source.activities) return listed(visual, source, units);
  switch (source.label) {
    case 'Drive totals':
      return totals(visual, result, driveMetrics(units), question);
    case 'Charging totals':
      return totals(
        visual,
        withCost(rowsOf(result.groups), result),
        chargeMetrics(units),
        question,
      );
    case 'Tire pressure':
      return tires(visual, result, units);
    case 'Battery capacity':
      return capacity(visual, result);
    case 'Parked energy':
      return parked(visual, result);
    case 'Latest status':
      return status(visual, result, units);
    default:
      return null;
  }
}

// Dates as the results give them, read at noon so no time zone moves the day.
const noon = (day: string) => Date.parse(`${day}T12:00:00`);
const dayLabel = (day: string) => shortDate(noon(day));
const withYear = (day: string) =>
  new Date(noon(day)).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

function rangeText(from: string | null, to: string | null): string | null {
  if (!from || !to) return null;
  if (from === to) return withYear(from);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${sameYear ? dayLabel(from) : withYear(from)} – ${withYear(to)}`;
}

interface Metric {
  key: string;
  label: string;
  unit: string;
  digits: number;
  /** Adds up, so a period without any is zero rather than unknown. */
  adds: boolean;
  /** Words in a question that ask for it. */
  asked: RegExp;
}

function driveMetrics(units: Row): Metric[] {
  // "mi/kWh (higher is better)"
  const unit = str(units.efficiency)?.replace(/ \(.*\)$/, '');
  return [
    {
      key: 'distance',
      label: 'Distance',
      unit: str(units.distance) ?? '',
      digits: 1,
      adds: true,
      asked: /\b(far|distance|miles?|mileage|kilomet\w+|km)\b/i,
    },
    {
      key: 'efficiency',
      label: 'Efficiency',
      unit: unit ?? '',
      digits: 2,
      adds: false,
      asked: /efficien|mi\/kwh|kwh\/100|\b(cold|weather|temperature|hills?|climb)/i,
    },
    {
      key: 'energy_used',
      label: 'Energy',
      unit: str(units.energy) ?? '',
      digits: 1,
      adds: true,
      asked: /\b(energy|kwh|electricity)\b/i,
    },
    {
      key: 'drives',
      label: 'Drives',
      unit: '',
      digits: 0,
      adds: true,
      asked: /\b(how many|how often|most often|number of|count)\b/i,
    },
  ];
}

function chargeMetrics(units: Row): Metric[] {
  const currency = str(units.currency);
  return [
    {
      key: 'energy_added',
      label: 'Energy',
      unit: str(units.energy) ?? '',
      digits: 1,
      adds: true,
      asked: /\b(energy|kwh|electricity)\b/i,
    },
    // Without one currency for all of it, costs can't go on one scale.
    ...(currency
      ? [
          {
            key: 'cost',
            label: 'Cost',
            unit: currency,
            digits: 2,
            adds: true,
            asked: /\b(costs?|spen[dt]\w*|paid|pay|money|price|expensive|cheap\w*|bill)\b|\$/i,
          },
        ]
      : []),
    {
      key: 'charges',
      label: 'Charges',
      unit: '',
      digits: 0,
      adds: true,
      asked: /\b(how many|how often|most often|number of|count|times)\b/i,
    },
  ];
}

/** Recorded and estimated costs added together, saying so. */
function withCost(groups: Row[], result: Row): Row {
  const sum = (key: string) => groups.reduce((all, g) => all + (num(g[key]) ?? 0), 0);
  const notes = [];
  if (groups.some((g) => num(g.estimated_cost) != null)) {
    notes.push('Cost includes charges priced at your saved rates.');
  }
  const without = sum('charges_without_cost');
  if (without > 0) {
    notes.push(
      without === 1 ? '1 charge has no cost.' : `${without.toLocaleString()} charges have no cost.`,
    );
  }
  return {
    ...result,
    cost_notes: notes,
    groups: groups.map((g) => {
      const costs = [num(g.recorded_cost), num(g.estimated_cost)].filter((c) => c != null);
      return { ...g, cost: costs.length ? costs.reduce((a, b) => a + b, 0) : null };
    }),
  };
}

/** The metric a question asks about first, then the rest. */
function byQuestion(metrics: Metric[], question: string): Metric[] {
  const at = (m: Metric) => {
    const found = question.search(m.asked);
    return found < 0 ? Infinity : found;
  };
  // The sort keeps the usual order among those the question doesn't mention.
  return [...metrics].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
}

const figureOf = (m: Metric, value: number): Figure =>
  m.key === 'cost'
    ? { label: m.label, value: formatMoney(String(value), m.unit) }
    : { label: m.label, value: fmt(value, m.digits), unit: m.unit };

function totals(visual: Visual, result: Row, metrics: Metric[], question: string): Visual {
  const groups = rowsOf(result.groups);
  const known = byQuestion(
    metrics.filter((m) => groups.some((g) => num(g[m.key]) != null)),
    question,
  );
  const leftOut = num(result.less_visited_places_left_out);
  if (leftOut) visual.notes.push(`${leftOut.toLocaleString()} less visited places aren’t shown.`);
  if (Array.isArray(result.cost_notes) && known.some((m) => m.key === 'cost')) {
    visual.notes.push(...(result.cost_notes as string[]));
  }
  if (groups.length === 1) {
    const [only] = groups as [Row];
    const name = str(only.group);
    if (name && name !== 'all') {
      const period = periodOf(name);
      visual.detail = [visual.detail, period ? period.label(true) : name]
        .filter(Boolean)
        .join(' · ');
    }
    visual.figures = known.flatMap((m) => {
      const value = num(only[m.key]);
      return value == null ? [] : [figureOf(m, value)];
    });
    return visual;
  }
  visual.views = known.flatMap((m): View[] => {
    const chart = chartOf(groups, m);
    return chart ? [{ id: m.key, label: m.label, unit: m.unit, digits: m.digits, chart }] : [];
  });
  return visual;
}

function chartOf(groups: Row[], metric: Metric): View['chart'] | null {
  const values = groups.map((g) => ({ name: str(g.group) ?? '', value: num(g[metric.key]) }));
  const series = [{ key: metric.key, label: metric.label }];
  const rows = periodRows(groups, (g) => ({
    [metric.key]: num(g?.[metric.key]) ?? (metric.adds && !g ? 0 : null),
  }));
  if (rows === 'too many') return null;
  if (rows) return { type: 'periods', mark: metric.adds ? 'bar' : 'line', series, rows };
  const shown = values.flatMap(({ name, value }) =>
    value == null ? [] : [{ label: name.replace(/^all \((.*)\)$/, '$1'), value }],
  );
  // Bands of temperature or climb come in order; anything else is best ranked.
  const inOrder = values.some(({ name }) => /°[FC]$|hill|level/.test(name));
  const last = (label: string) => (label === 'unknown' ? 1 : 0);
  if (!inOrder) shown.sort((a, b) => last(a.label) - last(b.label) || b.value - a.value);
  const nice = shown.map(({ label, value }) => ({ label: fieldLabel(label), value }));
  return nice.length ? { type: 'categories', ranked: !inOrder, rows: nice } : null;
}

interface Period {
  key: string;
  label(full: boolean): string;
  next(): string;
}

const shifted = (day: string, days: number) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

/** A group's name as a day, week or month, if it's one. */
function periodOf(name: string): Period | null {
  if (/^\d{4}-\d{2}$/.test(name)) {
    return {
      key: name,
      label: (full) =>
        new Date(noon(`${name}-01`)).toLocaleDateString([], {
          month: 'short',
          year: full ? 'numeric' : '2-digit',
        }),
      next: () => shifted(`${name}-28`, 4).slice(0, 7),
    };
  }
  const [, week, day] = /^(week of )?(\d{4}-\d{2}-\d{2})$/.exec(name) ?? [];
  if (!day) return null;
  return {
    key: day,
    label: (full) =>
      week && full ? `Week of ${withYear(day)}` : (full ? withYear : dayLabel)(day),
    next: () => `${week ?? ''}${shifted(day, week ? 7 : 1)}`,
  };
}

/**
 * Groups by period as chart rows. A period without any drives or charges isn't
 * in the results, so it's put back: left out, a quiet month would look like
 * there never was one. Null when the groups aren't periods.
 */
function periodRows(groups: Row[], valuesOf: (group: Row | null) => Record<string, number | null>) {
  const named = new Map(groups.map((g) => [str(g.group) ?? '', g]));
  const names = [...named.keys()];
  if (names.length < 2 || names.some((name) => !periodOf(name))) return null;
  const last = names.at(-1)!;
  const rows = [];
  for (let name = names[0]!; ; name = periodOf(name)!.next()) {
    if (rows.length >= MAX_PERIODS) return 'too many';
    rows.push({ label: periodOf(name)!.label(true), values: valuesOf(named.get(name) ?? null) });
    if (name === last) return rows;
  }
}

const TIRES: Series[] = [
  { key: 'front_left', label: 'Front left' },
  { key: 'front_right', label: 'Front right' },
  { key: 'rear_left', label: 'Rear left' },
  { key: 'rear_right', label: 'Rear right' },
];

function tires(visual: Visual, result: Row, units: Row): Visual {
  const unit = str(units.pressure) ?? '';
  const digits = unit === 'bar' ? 2 : 1;
  const groups = rowsOf(result.groups);
  const average = (g: Row | null, tire: string) => num(g?.[`${tire}_average`]);
  if (groups.length === 1) {
    visual.detail = [visual.detail, 'average'].filter(Boolean).join(' · ');
    visual.figures = TIRES.flatMap(({ key, label }) => {
      const value = average(groups[0]!, key);
      return value == null ? [] : [{ label, value: fmt(value, digits), unit }];
    });
    return visual;
  }
  const series = TIRES.filter(({ key }) => groups.some((g) => average(g, key) != null));
  const rows = periodRows(groups, (g) =>
    Object.fromEntries(series.map(({ key }) => [key, average(g, key)])),
  );
  if (series.length && rows && rows !== 'too many') {
    const chart = { type: 'periods' as const, mark: 'line' as const, series, rows };
    visual.views = [{ id: 'pressure', label: 'Average pressure', unit, digits, chart }];
  }
  return visual;
}

function capacity(visual: Visual, result: Row): Visual {
  const months = rowsOf(result.end_of_each_month).map((m) => ({
    group: m.month,
    capacity: m.capacity,
  }));
  const end = (value: unknown, label: string): Figure[] => {
    const kwh = isRow(value) ? num(value.capacity) : null;
    const date = isRow(value) ? str(value.date) : null;
    return kwh == null || !date
      ? []
      : [{ label: `${label}, ${withYear(date)}`, value: fmt(kwh, 1), unit: 'kWh' }];
  };
  visual.figures = [...end(result.first, 'First'), ...end(result.latest, 'Latest')];
  const rows = periodRows(months, (m) => ({ capacity: num(m?.capacity) }));
  if (rows && rows !== 'too many') {
    const series = [{ key: 'capacity', label: 'Capacity' }];
    const chart = { type: 'periods' as const, mark: 'line' as const, series, rows };
    visual.views = [{ id: 'capacity', label: 'Capacity', unit: 'kWh', digits: 1, chart }];
  }
  visual.notes.push('Rivian’s estimate. It reads lower in cold weather.');
  return visual;
}

function parked(visual: Visual, result: Row): Visual {
  const kwh = (label: string, value: unknown): Figure[] => {
    const known = num(value);
    return known == null ? [] : [{ label, value: fmt(known, 1), unit: 'kWh' }];
  };
  visual.figures = [...kwh('Total', result.total), ...kwh('A day', result.average_per_day)];
  const uses = isRow(result.by_use) ? result.by_use : {};
  const shares = Object.entries(uses)
    .flatMap(([use, value]) => {
      const known = num(value);
      return known ? [{ label: fieldLabel(use), value: known }] : [];
    })
    .sort((a, b) => b.value - a.value);
  if (shares.length) {
    visual.views.push({
      id: 'use',
      label: 'By use',
      unit: 'kWh',
      digits: 1,
      chart: { type: 'categories', ranked: true, rows: shares },
    });
  }
  const days = rowsOf(result.days).map((d) => ({ group: d.date, energy_used: d.energy_used }));
  // A day without a reading is unknown, not zero.
  const rows = periodRows(days, (d) => ({ energy_used: num(d?.energy_used) }));
  if (rows && rows !== 'too many') {
    const series = [{ key: 'energy_used', label: 'Energy used' }];
    const chart = { type: 'periods' as const, mark: 'bar' as const, series, rows };
    visual.views.push({ id: 'day', label: 'By day', unit: 'kWh', digits: 1, chart });
  }
  return visual;
}

function status(visual: Visual, result: Row, units: Row): Visual {
  const hours = num(result.last_heard_hours_ago);
  visual.detail =
    hours == null
      ? null
      : hours < 1
        ? 'As of the last hour'
        : hours < 48
          ? `As of ${fmt(hours, 0)} h ago`
          : `As of ${fmt(hours / 24, 0)} days ago`;
  const distance = str(units.distance) ?? '';
  const pressure = str(units.pressure) ?? '';
  const tire = isRow(result.tire_pressure) ? result.tire_pressure : {};
  const all: [string, unknown, string, number][] = [
    ['Battery', result.battery_level, '%', 0],
    ['Range', result.estimated_range, distance, 0],
    ['Charge limit', result.charge_limit, '%', 0],
    ['Odometer', result.odometer, distance, 0],
    ...TIRES.map(({ key, label }): [string, unknown, string, number] => [
      label,
      tire[key],
      pressure,
      pressure === 'bar' ? 2 : 1,
    ]),
  ];
  visual.figures = all.flatMap(([label, value, unit, digits]) => {
    const known = num(value);
    return known == null ? [] : [{ label, value: fmt(known, digits), unit }];
  });
  return visual;
}

const joined = (parts: (string | null | false)[]) => parts.filter(Boolean).join(' · ');

/** Drives or charges one by one. Each row goes with the record at its place in the list. */
function listed(visual: Visual, source: AskSourceDto, units: Row): Visual {
  const { kind, records } = source.activities!;
  const rows = rowsOf(source.result[kind === 'drive' ? 'drives' : 'charges']);
  const order = str(source.result.order);
  visual.detail = joined([visual.detail, order && `${order} first`]);
  visual.records = records.flatMap((record, i): RecordRow[] => {
    const row = rows[i];
    if (!row) return [];
    const words = kind === 'drive' ? driveWords(row, units, order) : chargeWords(row, order);
    const when = `${longDate(record.startedAt)}, ${clock(record.startedAt)}`;
    return [
      {
        ...record,
        title: words.title ?? when,
        detail: joined([words.title && when, ...words.detail]),
        value: words.value,
      },
    ];
  });
  return visual;
}

const measure = (value: unknown, unit: unknown, digits: number): string | null => {
  const known = num(value);
  return known == null ? null : `${fmt(known, digits)} ${str(unit) ?? ''}`.trim();
};

function driveWords(row: Row, units: Row, order: string | null) {
  const [from, to] = [str(row.from), str(row.to)];
  const distance = measure(row.distance, units.distance, 1);
  const efficiency = measure(row.efficiency, str(units.efficiency)?.replace(/ \(.*\)$/, ''), 2);
  const temperature = measure(row.outside_temperature, '', 0);
  const degrees = temperature && `${temperature}${str(units.outside_temperature) ?? '°'}`;
  const climbed = measure(row.elevation_climbed, units.elevation, 0);
  // Listed for what it was ranked by.
  const value = /efficient/.test(order ?? '')
    ? efficiency
    : /coldest|warmest/.test(order ?? '')
      ? degrees
      : /climbing/.test(order ?? '')
        ? climbed
        : distance;
  return {
    title: from || to ? `${from ?? 'Unknown'} → ${to ?? 'Unknown'}` : null,
    detail: [distance, efficiency, degrees, climbed && `${climbed} up`].filter(
      (part) => part && !part.startsWith(value ?? '\0'),
    ) as string[],
    value: value ?? '–',
  };
}

function chargeWords(row: Row, order: string | null) {
  const energy = measure(row.energy_added, 'kWh', 1);
  const cost = num(row.cost);
  const money =
    cost == null
      ? null
      : `${formatMoney(String(cost), str(row.currency))}${row.cost_is_estimate ? ' (est.)' : ''}`;
  const byCost = order === 'most expensive';
  return {
    title: str(row.place) ?? (row.home_or_away === 'home' ? 'Home' : 'Away'),
    detail: [byCost ? energy : money].filter(Boolean) as string[],
    value: (byCost ? money : energy) ?? '–',
  };
}
