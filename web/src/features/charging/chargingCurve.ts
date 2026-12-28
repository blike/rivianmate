import type { ChargingCurvePointDto } from '@server/api-types';

/** Trim only outside recorded charging; preserve pauses within it and live forecasts. */
export function chargingCurveWindow(curve: readonly ChargingCurvePointDto[]) {
  const recorded = curve
    .filter((p) => !p.projected)
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const first = recorded.findIndex(
    (p) => p.powerKw != null && Number.isFinite(p.powerKw) && p.powerKw > 0,
  );
  const last = recorded.reduce(
    (index, p, i) => (p.powerKw != null && Number.isFinite(p.powerKw) && p.powerKw > 0 ? i : index),
    -1,
  );
  // SOC alone doesn't establish charging boundaries. Keep it as an explicit fallback.
  const active = first < 0 ? recorded : recorded.slice(first, last + 1);
  const end = active.at(-1)?.ts;
  const forecast = curve
    .filter((p) => p.projected && (!end || Date.parse(p.ts) > Date.parse(end)))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const points = [...active, ...forecast];
  return { points, originMs: points[0] ? Date.parse(points[0].ts) : null };
}

/** Maximum gap allowed when interpolating a charging milestone. */
const MAX_MILESTONE_GAP_MS = 45 * 60_000;

/**
 * Elapsed time between two SoC milestones in recorded curve data. Forecast
 * points are excluded, and large gaps are not interpolated across.
 */
export function timeBetweenSoc(
  curve: readonly ChargingCurvePointDto[],
  fromSoc: number,
  toSoc: number,
): number | null {
  if (
    !Number.isFinite(fromSoc) ||
    !Number.isFinite(toSoc) ||
    fromSoc < 0 ||
    toSoc > 100 ||
    toSoc <= fromSoc
  )
    return null;

  const points = curve
    .filter(
      (p) =>
        !p.projected &&
        p.powerKw != null &&
        Number.isFinite(p.powerKw) &&
        p.powerKw > 0 &&
        p.soc != null &&
        Number.isFinite(p.soc) &&
        p.soc >= 0 &&
        p.soc <= 100 &&
        Number.isFinite(Date.parse(p.ts)),
    )
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));

  const crossing = (target: number): number | null => {
    if (points[0]?.soc === target) return Date.parse(points[0].ts);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const start = Date.parse(a.ts);
      const end = Date.parse(b.ts);
      const gap = end - start;
      if (
        gap <= 0 ||
        gap > MAX_MILESTONE_GAP_MS ||
        a.soc == null ||
        b.soc == null ||
        b.soc <= a.soc ||
        a.soc > target ||
        b.soc < target
      )
        continue;
      return start + ((target - a.soc) / (b.soc - a.soc)) * gap;
    }
    return null;
  };

  const start = crossing(fromSoc);
  const end = crossing(toSoc);
  return start != null && end != null && end > start ? (end - start) / 1000 : null;
}
