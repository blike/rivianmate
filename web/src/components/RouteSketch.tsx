const SIZE = 100;

/** A route's shape without a map under it, for when a map can't be shown. */
export function RouteSketch(props: { trail: readonly [number, number][] }) {
  const { trail } = props;
  if (trail.length < 2) return null;
  // Enough to look the same; a long drive has thousands.
  const step = Math.max(1, Math.floor(trail.length / 500));
  const kept = trail.filter((_, i) => i % step === 0 || i === trail.length - 1);
  // A degree of longitude is shorter the farther from the equator.
  const squeeze = Math.cos((kept[0]![0] * Math.PI) / 180);
  const points = kept.map(([lat, lon]) => [lon * squeeze, -lat] as const);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [wide, high] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const scale = SIZE / (Math.max(wide, high) || 1);
  const at = ([x, y]: readonly [number, number]) =>
    [(x - left) * scale, (y - top) * scale] as const;
  const [start, end] = [at(points[0]!), at(points.at(-1)!)];
  return (
    <svg
      role="img"
      aria-label="The route’s shape"
      viewBox={`-6 -6 ${wide * scale + 12} ${high * scale + 12}`}
      className="min-h-0 w-full flex-1"
    >
      <polyline
        points={points
          .map((p) =>
            at(p)
              .map((n) => n.toFixed(2))
              .join(','),
          )
          .join(' ')}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={start[0]} cy={start[1]} r="2" fill="var(--text-muted)" />
      <circle cx={end[0]} cy={end[1]} r="2.5" fill="var(--accent)" />
    </svg>
  );
}
