import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { DriveDto } from '@server/api-types';
import { useDrives, useInsights, useUnits, useVehicleState } from '../../api/hooks';
import { Dot } from '../../components/Dot';
import { fmt, fmtDuration, location, nv, sv, titleCase } from '../../lib/state';
import {
  type Navigation,
  arrivalFacts,
  moreStops,
  nextStop,
  routeProgress,
} from '../../lib/navigation';
import { HORIZON_Y, VIEW, buildScene, miniMap, trailBearing } from './hudScene';
import { useActiveDriveTrail } from './useActiveDriveTrail';

/** The drive under way as a heads-up display; nothing while the vehicle isn't driving. */
export function LiveDriveHud(props: { vehicleId: string }) {
  const { data: drives } = useDrives(props.vehicleId);
  const { data: state } = useVehicleState(props.vehicleId);
  const { data: insights } = useInsights(props.vehicleId);
  const trail = useActiveDriveTrail(props.vehicleId);
  const drive = drives?.[0] && !drives[0].endedAt ? drives[0] : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!drive) return;
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, [drive]);
  const loc = location(state);
  if (!drive || !loc) return null;
  return (
    <DriveHud
      drive={drive}
      at={[loc.lat, loc.lon]}
      bearing={loc.bearing}
      speedKmh={loc.speedMps != null ? Math.max(0, loc.speedMps) * 3.6 : null}
      trail={trail ?? []}
      navigation={insights?.navigation ?? null}
      battery={nv(state, 'batteryLevel')}
      rangeKm={nv(state, 'distanceToEmpty')}
      gear={sv(state, 'gearStatus')}
      driveMode={sv(state, 'driveMode')}
      altitudeM={nv(state, 'gnssAltitude')}
      now={now}
    />
  );
}

const GEARS = ['P', 'R', 'N', 'D'] as const;
const GEAR_OF: Record<string, (typeof GEARS)[number]> = {
  park: 'P',
  reverse: 'R',
  neutral: 'N',
  drive: 'D',
};
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function DriveHud(props: {
  drive: DriveDto;
  at: [number, number];
  /** Degrees from north; taken from the trail when the vehicle hasn't said. */
  bearing: number | null;
  speedKmh: number | null;
  /** The route so far, ending at the vehicle. */
  trail: [number, number][];
  navigation: Navigation | null;
  battery: number | null;
  rangeKm: number | null;
  gear: string | null;
  driveMode: string | null;
  altitudeM: number | null;
  now: number;
}) {
  const u = useUnits();
  const id = useId().replaceAll(':', '');
  const { drive: d, navigation: nav } = props;
  const bearing = props.bearing ?? trailBearing(props.trail) ?? 0;
  const route = nav?.route ?? null;
  const stops = nav && nav.stops.length > 1 ? nav.stops.slice(0, -1) : [];

  const scene = useMemo(
    () =>
      buildScene({
        at: props.at,
        bearing,
        route,
        stops: stops.map((s) => [s.lat, s.lon] as [number, number]),
        destination: nav ? [nav.destination.lat, nav.destination.lon] : null,
        travelledM: (d.distanceKm ?? 0) * 1000,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.at[0], props.at[1], bearing, route, nav, d.distanceKm],
  );
  const mini = useMemo(
    () => miniMap({ at: props.at, bearing, trail: props.trail, route, radius: 52, spanM: 2500 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.at[0], props.at[1], bearing, props.trail, route],
  );

  const next = nav ? nextStop(nav) : null;
  const arrival = nav ? arrivalFacts(nav, u) : null;
  const progress = nav ? routeProgress(d.distanceKm, nav.remainingKm) : null;
  const gear = props.gear ? GEAR_OF[props.gear] : 'D';
  const speed = props.speedKmh != null ? Math.round(u.distance(props.speedKmh)!) : null;
  const used =
    d.startBattery != null && props.battery != null ? d.startBattery - props.battery : null;
  const sky = `hud-sky-${id}`;
  const road = `hud-road-${id}`;
  const fade = `hud-fade-${id}`;
  const glow = `hud-glow-${id}`;

  return (
    <Link
      to="/drives"
      className="card card-link card-link--live relative block overflow-hidden"
      aria-label="Drive under way"
    >
      <div className="relative aspect-[4/5] max-h-[30rem] w-full sm:aspect-[1000/440] sm:min-h-80">
        <svg
          viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
          preserveAspectRatio="xMidYMax slice"
          className="absolute inset-0 h-full w-full"
          aria-hidden
        >
          <defs>
            <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#0b0c0c" />
              <stop offset={HORIZON_Y / VIEW.height} stopColor="#1b1b17" />
              <stop offset={HORIZON_Y / VIEW.height + 0.001} stopColor="#141412" />
              <stop offset="1" stopColor="#0c0c0b" />
            </linearGradient>
            <linearGradient
              id={road}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={HORIZON_Y}
              x2="0"
              y2={VIEW.height}
            >
              <stop offset="0" stopColor="var(--accent)" stopOpacity="0" />
              <stop offset="0.25" stopColor="var(--accent)" stopOpacity="0.16" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity="0.34" />
            </linearGradient>
            <linearGradient
              id={fade}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={HORIZON_Y}
              x2="0"
              y2={VIEW.height}
            >
              <stop offset="0" stopColor="#fffff0" stopOpacity="0" />
              <stop offset="1" stopColor="#fffff0" stopOpacity="0.09" />
            </linearGradient>
            <filter id={glow} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="4" />
            </filter>
          </defs>

          <rect width={VIEW.width} height={VIEW.height} fill={`url(#${sky})`} />
          {/* The horizon's glow. */}
          <ellipse
            cx={VIEW.width / 2}
            cy={HORIZON_Y}
            rx={VIEW.width * 0.55}
            ry={26}
            fill="var(--accent)"
            opacity="0.06"
            filter={`url(#${glow})`}
          />
          <line
            x1="0"
            x2={VIEW.width}
            y1={HORIZON_Y}
            y2={HORIZON_Y}
            stroke="var(--accent)"
            strokeOpacity="0.18"
          />

          {/* The ground. */}
          <g stroke={`url(#${fade})`} strokeWidth="1">
            {scene.grid.map((g, i) => (
              <line key={i} x1={g.line[0]} y1={g.line[1]} x2={g.line[2]} y2={g.line[3]} />
            ))}
          </g>

          {/* The road ahead. */}
          {scene.road && (
            <>
              <polygon points={scene.road} fill={`url(#${road})`} />
              <polygon
                points={scene.road}
                fill="none"
                stroke="var(--accent)"
                strokeOpacity="0.55"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </>
          )}
          {scene.centre && (
            <>
              <polyline
                points={scene.centre}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="6"
                opacity="0.35"
                filter={`url(#${glow})`}
              />
              <polyline
                points={scene.centre}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2"
                strokeDasharray={nav ? undefined : '10 12'}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Stops and the destination, standing on the route. */}
          {scene.marks.map((m) => (
            <g
              key={`${m.kind}-${m.n}`}
              transform={`translate(${m.at.x.toFixed(1)} ${m.at.y.toFixed(1)}) scale(${m.scale.toFixed(2)})`}
            >
              <line y1="0" y2="-58" stroke="var(--accent)" strokeWidth="2" />
              <ellipse rx="10" ry="3" fill="var(--accent)" opacity="0.5" />
              {m.kind === 'destination' ? (
                <path
                  d="M0 -88 l14 14 -14 14 -14 -14z"
                  fill="var(--accent)"
                  stroke="#111"
                  strokeWidth="2"
                />
              ) : (
                <>
                  <circle cy="-72" r="13" fill="#111" stroke="var(--accent)" strokeWidth="2" />
                  <text
                    y="-67.5"
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="700"
                    fill="var(--accent)"
                  >
                    {m.n}
                  </text>
                </>
              )}
            </g>
          ))}

          <RearView />
        </svg>

        {/* A vignette, so the readouts stand off the scene. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(120% 90% at 50% 70%, transparent 55%, rgb(8 8 7 / 0.75) 100%), linear-gradient(to bottom, rgb(8 8 7 / 0.65), transparent 32%)',
          }}
        />

        <CompassTape bearing={bearing} />

        {/* Speed and gear. */}
        <div className="absolute top-4 left-4 sm:top-6 sm:left-7">
          <div className="flex items-center gap-2">
            <Dot color="var(--accent)" pulse size="md" />
            <span className="eyebrow text-(--accent)">Driving now</span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="readout text-[3.5rem] font-light text-(--text-primary) [text-shadow:0_0_24px_rgb(245_197_24/0.25)] sm:text-[5rem]">
              {speed ?? '—'}
            </span>
            <span className="text-sm font-medium text-(--text-muted)">{u.speedUnit}</span>
          </div>
          <div className="mt-2 flex items-center gap-3">
            <span className="flex gap-1 text-xs font-semibold tabular-nums">
              {GEARS.map((g) => (
                <span
                  key={g}
                  className={
                    g === gear
                      ? 'rounded bg-(--accent) px-1.5 text-(--on-accent)'
                      : 'px-0.5 text-(--text-muted)'
                  }
                >
                  {g}
                </span>
              ))}
            </span>
            {props.driveMode && (
              <span className="text-xs text-(--text-secondary)">{titleCase(props.driveMode)}</span>
            )}
          </div>
        </div>

        {/* Where it's headed. */}
        <div className="absolute top-4 right-4 max-w-[55%] text-right sm:top-6 sm:right-7">
          {nav ? (
            <>
              <div className="eyebrow text-(--text-muted)">
                {stops.length > 0 ? 'Next stop' : 'Destination'}
              </div>
              <div className="mt-1 truncate text-lg font-medium tracking-[-0.01em] text-(--text-primary) sm:text-xl">
                {next?.name ?? 'Destination'}
              </div>
              {next && next.after > 0 && (
                <div className="truncate text-xs text-(--text-muted)">
                  then {moreStops(next.after)} · {nav.destination.name ?? 'destination'}
                </div>
              )}
              <div className="mt-2 flex justify-end gap-4 text-sm tabular-nums">
                <Readout label="Arrive">{arrival?.eta ?? '—'}</Readout>
                <Readout label="Left">{arrival?.timeLeft ?? '—'}</Readout>
                <Readout label="To go">{arrival?.distanceLeft ?? '—'}</Readout>
              </div>
            </>
          ) : (
            <>
              <div className="eyebrow text-(--text-muted)">From</div>
              <div className="mt-1 truncate text-lg font-medium text-(--text-primary)">
                {d.start?.label ?? 'Locating start…'}
              </div>
              <div className="text-xs text-(--text-muted)">No destination set</div>
            </>
          )}
        </div>

        {/* Battery and range. */}
        <div className="absolute bottom-5 left-4 w-[42%] max-w-56 sm:w-[30%] sm:left-7">
          <div className="flex items-baseline justify-between">
            <span className="eyebrow text-(--text-muted)">Battery</span>
            {nav?.arrivalSoc != null && (
              <span className="hidden text-[0.6875rem] text-(--text-muted) tabular-nums sm:inline">
                arrive {fmt(nav.arrivalSoc, 0)}%
              </span>
            )}
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="readout text-3xl font-light">{fmt(props.battery, 0)}</span>
            <span className="text-sm text-(--text-muted)">%</span>
            <span className="ml-auto text-sm text-(--text-secondary) tabular-nums">
              {u.formatDistance(props.rangeKm)}
            </span>
          </div>
          <BatteryMeter
            level={props.battery}
            start={d.startBattery}
            arrival={nav?.arrivalSoc ?? null}
          />
          <div className="mt-1.5 text-[0.6875rem] text-(--text-muted) tabular-nums">
            {used != null && used > 0 ? `−${fmt(used, 1)}% this drive` : 'Battery this drive'}
          </div>
        </div>

        {/* The drive so far, and the route from above. */}
        <div className="absolute right-4 bottom-5 flex items-end gap-4 sm:right-7">
          <dl className="hidden gap-y-2 text-right text-sm tabular-nums sm:grid">
            <Readout label="Driven">{u.formatDistance(d.distanceKm, 1)}</Readout>
            <Readout label="Elapsed">{fmtDuration(d.startedAt, null, props.now)}</Readout>
            <Readout label="Efficiency">{u.formatEfficiency(d.distanceKm, d.energyKwh)}</Readout>
            {props.altitudeM != null && (
              <Readout label="Elevation">{u.formatElevation(props.altitudeM)}</Readout>
            )}
          </dl>
          <MiniMap trail={mini.trail} route={mini.route} />
        </div>

        {/* How far along the route. */}
        {progress != null && (
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-[rgb(255_255_240/0.06)]">
            <div
              className="h-full bg-(--accent) shadow-[0_0_10px_var(--accent)]"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        )}
      </div>
    </Link>
  );
}

function Readout(props: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="eyebrow !text-[0.625rem] text-(--text-muted)">{props.label}</dt>
      <dd className="font-medium text-(--text-primary)">{props.children}</dd>
    </div>
  );
}

/** The battery left, what this drive has used of it, and where navigation expects it to arrive. */
function BatteryMeter(props: {
  level: number | null;
  start: number | null;
  arrival: number | null;
}) {
  const level = props.level ?? 0;
  const color =
    level < 15 ? 'var(--status-critical)' : level < 25 ? 'var(--status-warning)' : 'var(--accent)';
  return (
    <div className="relative mt-2 h-1.5 rounded-full bg-[rgb(255_255_240/0.08)]">
      {props.start != null && props.start > level && (
        <div
          className="absolute inset-y-0 rounded-full bg-[color-mix(in_srgb,var(--status-critical)_45%,transparent)]"
          style={{ left: `${level}%`, width: `${props.start - level}%` }}
        />
      )}
      <div
        className="absolute inset-y-0 left-0 rounded-full"
        style={{ width: `${level}%`, background: color, boxShadow: `0 0 8px ${color}` }}
      />
      {props.arrival != null && (
        <div
          className="absolute -top-1 -bottom-1 w-px bg-(--text-primary)"
          style={{ left: `${props.arrival}%` }}
          title="Arrival battery"
        />
      )}
    </div>
  );
}

/** A heading tape: the bearing under a fixed caret, ticks every 15°. */
function CompassTape(props: { bearing: number }) {
  const span = 120;
  const ticks: { deg: number; x: number }[] = [];
  const startDeg = Math.ceil((props.bearing - span / 2) / 15) * 15;
  for (let deg = startDeg; deg <= props.bearing + span / 2; deg += 15) {
    ticks.push({ deg: ((deg % 360) + 360) % 360, x: ((deg - props.bearing) / span + 0.5) * 100 });
  }
  const label = COMPASS[Math.round(props.bearing / 45) % 8];
  return (
    <div className="absolute top-4 left-1/2 hidden w-64 -translate-x-1/2 md:block">
      <div
        className="relative h-7"
        style={{
          maskImage: 'linear-gradient(to right, transparent, black 25%, black 75%, transparent)',
        }}
      >
        {ticks.map((t) => {
          const cardinal = t.deg % 45 === 0;
          return (
            <div
              key={t.deg}
              className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
              style={{ left: `${t.x}%` }}
            >
              <span
                className={`w-px ${cardinal ? 'h-2.5 bg-(--text-secondary)' : 'h-1.5 bg-(--text-muted)'}`}
              />
              {cardinal && (
                <span className="mt-0.5 text-[0.625rem] font-semibold text-(--text-secondary)">
                  {COMPASS[t.deg / 45]}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-0.5 text-center text-xs font-semibold tabular-nums text-(--accent)">
        <span aria-hidden>▲ </span>
        {label} {fmt(props.bearing, 0)}°
      </div>
    </div>
  );
}

/** The route from above, heading up: the way come in grey, the way ahead in the accent. */
function MiniMap(props: { trail: string | null; route: string | null }) {
  const id = useId().replaceAll(':', '');
  return (
    <svg viewBox="-56 -56 112 112" className="h-20 w-20 shrink-0 sm:h-28 sm:w-28" aria-hidden>
      <defs>
        <clipPath id={`mini-${id}`}>
          <circle r="52" />
        </clipPath>
      </defs>
      <circle r="54" fill="rgb(14 14 13 / 0.72)" stroke="rgb(255 255 240 / 0.14)" />
      <g clipPath={`url(#mini-${id})`}>
        <circle r="26" fill="none" stroke="rgb(255 255 240 / 0.06)" />
        <line y1="-52" y2="52" stroke="rgb(255 255 240 / 0.05)" />
        <line x1="-52" x2="52" stroke="rgb(255 255 240 / 0.05)" />
        {props.trail && (
          <polyline
            points={props.trail}
            fill="none"
            stroke="var(--text-muted)"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        {props.route && (
          <polyline
            points={props.route}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
      </g>
      <path
        d="M0 -7 L5.5 6 L0 3 L-5.5 6 Z"
        fill="var(--text-primary)"
        stroke="#000"
        strokeWidth="1"
      />
    </svg>
  );
}

/**
 * The vehicle from behind, standing where the road starts: a generic electric
 * pickup with a full-width light bar.
 */
function RearView() {
  return (
    <g transform={`translate(${VIEW.width / 2} 384)`}>
      <defs>
        <linearGradient id="hud-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a4d47" />
          <stop offset="0.45" stopColor="#2b2d29" />
          <stop offset="1" stopColor="#161715" />
        </linearGradient>
        <linearGradient id="hud-glass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#30343a" />
          <stop offset="1" stopColor="#0c0d0f" />
        </linearGradient>
        <linearGradient id="hud-sheen" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.12" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <filter id="hud-light" x="-20%" y="-400%" width="140%" height="900%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
        <radialGradient id="hud-shadow">
          <stop offset="0" stopColor="#000" stopOpacity="0.85" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Its shadow on the road, and the light bar's glow on it. */}
      <ellipse cx="0" cy="2" rx="150" ry="16" fill="url(#hud-shadow)" />
      <ellipse
        cx="0"
        cy="6"
        rx="120"
        ry="6"
        fill="#ff2a1f"
        opacity="0.18"
        filter="url(#hud-light)"
      />

      {/* Tires. */}
      <rect x="-122" y="-44" width="38" height="46" rx="7" fill="#0a0a0a" />
      <rect x="84" y="-44" width="38" height="46" rx="7" fill="#0a0a0a" />

      {/* The cab and its rear glass. */}
      <path
        d="M-92 -112 C-88 -146 -74 -156 -56 -158 L56 -158 C74 -156 88 -146 92 -112 Z"
        fill="url(#hud-body)"
      />
      <path
        d="M-78 -116 C-74 -140 -64 -148 -50 -149 L50 -149 C64 -148 74 -140 78 -116 Z"
        fill="url(#hud-glass)"
      />
      <path d="M-60 -146 L60 -146" stroke="#fff" strokeOpacity="0.12" strokeWidth="2" />

      {/* Mirrors. */}
      <path d="M-104 -120 l-22 -4 q-6 2 -4 10 l26 2z" fill="#202220" />
      <path d="M104 -120 l22 -4 q6 2 4 10 l-26 2z" fill="#202220" />

      {/* The body: tailgate between the bed's sides. */}
      <path
        d="M-132 -112 Q-134 -66 -128 -34 Q-126 -22 -112 -22 L112 -22 Q126 -22 128 -34 Q134 -66 132 -112 Q132 -118 124 -118 L-124 -118 Q-132 -118 -132 -112 Z"
        fill="url(#hud-body)"
      />
      <rect x="-132" y="-118" width="264" height="10" rx="4" fill="url(#hud-sheen)" />
      <path d="M-104 -96 L104 -96 L100 -44 L-100 -44 Z" fill="#000" opacity="0.18" />

      {/* The light bar, full width, and its glow. */}
      <rect
        x="-128"
        y="-100"
        width="256"
        height="6"
        rx="3"
        fill="#ff3b2f"
        filter="url(#hud-light)"
        opacity="0.9"
      />
      <rect x="-128" y="-99" width="256" height="4" rx="2" fill="#ff5a4a" />
      <rect x="-128" y="-99" width="26" height="4" rx="2" fill="#ffd2cc" />
      <rect x="102" y="-99" width="26" height="4" rx="2" fill="#ffd2cc" />

      {/* Bumper and the plate's recess. */}
      <path
        d="M-128 -34 L128 -34 L122 -14 Q120 -8 112 -8 L-112 -8 Q-120 -8 -122 -14 Z"
        fill="#111210"
      />
      <rect
        x="-30"
        y="-64"
        width="60"
        height="22"
        rx="3"
        fill="#0d0d0c"
        stroke="#ffffff"
        strokeOpacity="0.07"
      />
    </g>
  );
}
