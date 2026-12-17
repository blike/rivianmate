import type { HistoryMetric } from '@server/api-types';

export const RANGES = [
  // Every reading where that stays light enough to draw; short averages beyond.
  { label: '24h', title: '24 hours', hours: 24, bucket: 'raw' },
  { label: '7d', title: '7 days', hours: 24 * 7, bucket: 'raw' },
  { label: '14d', title: '14 days', hours: 24 * 14, bucket: '5m' },
  { label: '30d', title: '30 days', hours: 24 * 30, bucket: '5m' },
  { label: '90d', title: '90 days', hours: 24 * 90, bucket: '15m' },
  { label: '6m', title: '6 months', hours: 24 * 182, bucket: '1h' },
  { label: '12m', title: '12 months', hours: 24 * 365, bucket: '1h' },
  // Everything recorded: no fixed length, so the window starts at the first
  // drive (see `rangeWindow`). Six hours a point, because day buckets are cut
  // in UTC, so each would straddle two local days.
  { label: 'all', title: 'All time', hours: Number.POSITIVE_INFINITY, bucket: '6h' },
] as const;

export type Range = (typeof RANGES)[number];
export type RangeLabel = Range['label'];

/** What the page opens on until a period is picked. */
export const DEFAULT_RANGE: RangeLabel = '7d';

export const rangeOf = (label: RangeLabel): Range =>
  RANGES.find((r) => r.label === label) ?? RANGES[1];

const RANGE_KEY = 'rivianmate.historyRange';

/** The period last picked in this browser, or the default without a usable one. */
export function loadRange(): RangeLabel {
  try {
    const saved = localStorage.getItem(RANGE_KEY);
    return RANGES.find((r) => r.label === saved)?.label ?? DEFAULT_RANGE;
  } catch {
    return DEFAULT_RANGE;
  }
}

export function saveRange(label: RangeLabel): void {
  try {
    localStorage.setItem(RANGE_KEY, label);
  } catch {
    // Only a convenience: the page would open on the default again.
  }
}

/** Whether a period has no fixed length, running from the first record instead. */
export const isAllTime = (range: Range): boolean => !Number.isFinite(range.hours);

/**
 * The periods beside this one that are worth loading ahead — the likeliest to be
 * picked next. All time is left out: its window is the whole history, which can be
 * arbitrarily heavier than the period on screen, and loading it unprompted would ask
 * for that without being asked.
 */
export function prefetchRanges(range: Range): Range[] {
  const i = RANGES.findIndex((r) => r.label === range.label);
  return [RANGES[i - 1], RANGES[i + 1]].filter((r): r is Range => r != null && !isAllTime(r));
}

/** How long another period loaded ahead stays fresh enough not to load again. */
export const PREFETCH_FRESH_MS = 5 * 60_000;

/**
 * How a period's queries refresh, spread over their options. All time is the whole
 * history, so it is read when picked and not polled; switching away and straight back
 * reuses that read rather than making it again.
 */
export const refreshOf = (range: Range) =>
  isAllTime(range) ? ({ refetchInterval: false, staleTime: PREFETCH_FRESH_MS } as const) : {};

type MetricKind = 'percent' | 'distance';

/** Raw values: range in km, odometer in metres. */
export const METRICS: { key: HistoryMetric; label: string; kind: MetricKind; scale?: number }[] = [
  { key: 'battery', label: 'Battery', kind: 'percent' },
  { key: 'range', label: 'Range', kind: 'distance' },
  { key: 'mileage', label: 'Odometer', kind: 'distance', scale: 1 / 1000 },
];
