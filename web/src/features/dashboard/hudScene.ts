/**
 * The chase-camera scene behind the drive HUD: the route ahead laid on the
 * ground and seen from just behind and above the vehicle, heading up.
 *
 * Distances along the ground are compressed (SCALE scene units a metre), so
 * the next kilometre or so reaches the horizon and a turn a block ahead reads
 * as one; the road is drawn wider than it is, to carry the vehicle.
 */

/** The SVG viewBox the scene is projected into. */
export const VIEW = { width: 1000, height: 440 } as const;

/** Scene units per metre along the ground. */
const SCALE = 1 / 12;
/** The camera: height above the ground, tilt down, focal length (px) and centre. */
const CAM = { height: 3.2, pitch: (9 * Math.PI) / 180, focal: 540, cx: VIEW.width / 2, cy: 180 };
/** How far ahead of the camera the vehicle sits, in scene units. */
export const VEHICLE_Z = 5.6;
/** Nothing nearer the camera than this is drawn. */
const NEAR = 1.2;
/** How much of the route is drawn, in metres. */
const FAR_M = 1800;
/** The road's width, in scene units. */
const ROAD = 4.6;

/** Where the horizon is, in viewBox px. */
export const HORIZON_Y = CAM.cy - CAM.focal * Math.tan(CAM.pitch);

export type Pt = { x: number; y: number };

/** [lat, lon] as metres east (x) and north (y) of an origin. */
export function toLocal(p: [number, number], origin: [number, number]): Pt {
  const cos = Math.cos((origin[0] * Math.PI) / 180);
  return { x: (p[1] - origin[1]) * 111_320 * cos, y: (p[0] - origin[0]) * 110_540 };
}

/** Metres east/north as metres right and ahead of a vehicle heading `bearing` (deg from north). */
export function toVehicle(p: Pt, bearing: number): { right: number; ahead: number } {
  const t = (bearing * Math.PI) / 180;
  return {
    right: p.x * Math.cos(t) - p.y * Math.sin(t),
    ahead: p.x * Math.sin(t) + p.y * Math.cos(t),
  };
}

/** A point on the ground (scene x right, z ahead of the camera) in viewBox px; null behind it. */
export function project(x: number, z: number, lift = 0): Pt | null {
  const { height, pitch, focal, cx, cy } = CAM;
  const y = lift - height;
  // The camera looks along (0, -sin, cos), tilted down; up is (0, cos, sin).
  const depth = -y * Math.sin(pitch) + z * Math.cos(pitch);
  const up = y * Math.cos(pitch) + z * Math.sin(pitch);
  if (depth <= 0.01) return null;
  return { x: cx + (focal * x) / depth, y: cy - (focal * up) / depth };
}

/** Metres right/ahead of the vehicle as scene x/z. */
const toScene = (v: { right: number; ahead: number }) => ({
  x: v.right * SCALE,
  z: VEHICLE_Z + v.ahead * SCALE,
});

/** The heading from the last two distinct points of a trail, in degrees from north. */
export function trailBearing(trail: [number, number][]): number | null {
  for (let i = trail.length - 1; i > 0; i--) {
    const a = trail[i - 1]!;
    const b = trail[i]!;
    const d = toLocal(b, a);
    if (Math.hypot(d.x, d.y) > 3) return ((Math.atan2(d.x, d.y) * 180) / Math.PI + 360) % 360;
  }
  return null;
}

/** The index of the route point nearest the vehicle. */
function nearestIndex(route: [number, number][], at: [number, number]): number {
  let best = 0;
  let bestD = Infinity;
  route.forEach((p, i) => {
    const d = toLocal(p, at);
    const dd = d.x * d.x + d.y * d.y;
    if (dd < bestD) {
      bestD = dd;
      best = i;
    }
  });
  return best;
}

export interface Scene {
  /** The road ahead, as an SVG polygon's points; null with nothing ahead in view. */
  road: string | null;
  /** Its centre line, as polyline points. */
  centre: string | null;
  /** Ground grid lines, as [x1, y1, x2, y2], with how far off each is (0 near, 1 far). */
  grid: { line: [number, number, number, number]; far: number }[];
  /** Stops and the destination in view: where, and how far ahead (m). */
  marks: { at: Pt; scale: number; metres: number; kind: 'stop' | 'destination'; n: number }[];
}

/**
 * The scene for a vehicle at `at` heading `bearing`, with the route ahead
 * (navigation's, which starts where it was last calculated) and its stops.
 * `travelledM` slides the grid toward the camera as the drive goes on.
 */
export function buildScene(opts: {
  at: [number, number];
  bearing: number;
  route: [number, number][] | null;
  stops?: [number, number][];
  destination?: [number, number] | null;
  travelledM?: number;
}): Scene {
  const { at, bearing } = opts;
  const vehicle = (p: [number, number]) => toVehicle(toLocal(p, at), bearing);

  // The route from the point nearest the vehicle on, starting at the vehicle.
  let path: { x: number; z: number }[] = [];
  if (opts.route && opts.route.length > 1) {
    const from = nearestIndex(opts.route, at);
    let run = 0;
    let prev = { right: 0, ahead: 0 };
    path.push(toScene(prev));
    for (const p of opts.route.slice(from + 1)) {
      const v = vehicle(p);
      run += Math.hypot(v.right - prev.right, v.ahead - prev.ahead);
      path.push(toScene(v));
      prev = v;
      if (run > FAR_M) break;
    }
  } else {
    // No route: the road straight ahead.
    path = [toScene({ right: 0, ahead: 0 }), toScene({ right: 0, ahead: FAR_M })];
  }
  path = densify(clipNear(path), 2.5);

  const left: Pt[] = [];
  const right: Pt[] = [];
  const centre: Pt[] = [];
  path.forEach((p, i) => {
    const a = path[Math.max(0, i - 1)]!;
    const b = path[Math.min(path.length - 1, i + 1)]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    // The normal on the ground, to the right of the direction of travel.
    const nx = (b.z - a.z) / len;
    const nz = -(b.x - a.x) / len;
    const l = project(p.x - (nx * ROAD) / 2, p.z - (nz * ROAD) / 2);
    const r = project(p.x + (nx * ROAD) / 2, p.z + (nz * ROAD) / 2);
    const c = project(p.x, p.z);
    if (l && r && c) {
      left.push(l);
      right.push(r);
      centre.push(c);
    }
  });
  const pts = (ps: Pt[]) => ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // Cross lines every 6 units, sliding with the distance travelled; lines along at a lane's spacing.
  const grid: Scene['grid'] = [];
  const step = 6;
  const shift = (((opts.travelledM ?? 0) * SCALE) % step) - step;
  for (let z = NEAR + step + shift; z < 140; z += step) {
    const a = project(-80, z);
    const b = project(80, z);
    if (a && b) grid.push({ line: [a.x, a.y, b.x, b.y], far: Math.min(1, z / 140) });
  }
  for (let x = -60; x <= 60; x += step) {
    const a = project(x, NEAR + 0.5);
    const b = project(x, 400);
    if (a && b) grid.push({ line: [a.x, a.y, b.x, b.y], far: 0.5 });
  }

  const marks: Scene['marks'] = [];
  const place = (p: [number, number], kind: 'stop' | 'destination', n: number) => {
    const v = vehicle(p);
    const metres = Math.hypot(v.right, v.ahead);
    if (v.ahead <= 0 || metres > FAR_M * 1.5) return;
    const s = toScene(v);
    const ground = project(s.x, s.z);
    if (!ground || ground.x < -50 || ground.x > VIEW.width + 50) return;
    const depth = s.z * Math.cos(CAM.pitch);
    marks.push({ at: ground, scale: Math.max(0.35, Math.min(1.4, 14 / depth)), metres, kind, n });
  };
  (opts.stops ?? []).forEach((s, i) => place(s, 'stop', i + 1));
  if (opts.destination) place(opts.destination, 'destination', (opts.stops?.length ?? 0) + 1);

  return {
    road: left.length > 1 ? pts([...left, ...right.reverse()]) : null,
    centre: centre.length > 1 ? pts(centre) : null,
    grid,
    marks,
  };
}

/** The path from where it first comes nearer than NEAR, cut there. */
function clipNear(path: { x: number; z: number }[]) {
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!;
    if (p.z >= NEAR) {
      const q = path[i - 1];
      if (q && q.z < NEAR) {
        const t = (NEAR - q.z) / (p.z - q.z);
        out.push({ x: q.x + (p.x - q.x) * t, z: NEAR });
      }
      out.push(p);
    } else if (out.length > 0) {
      break;
    }
  }
  return out;
}

/** Points no further apart than `max` scene units, so the road bends smoothly in perspective. */
function densify(path: { x: number; z: number }[], max: number) {
  const out: { x: number; z: number }[] = [];
  path.forEach((p, i) => {
    const q = path[i - 1];
    if (q) {
      const n = Math.ceil(Math.hypot(p.x - q.x, p.z - q.z) / max);
      for (let k = 1; k < n; k++) {
        out.push({ x: q.x + ((p.x - q.x) * k) / n, z: q.z + ((p.z - q.z) * k) / n });
      }
    }
    out.push(p);
  });
  return out;
}

/** A trail and route, top-down and heading up, fitted into a circle of `radius` px around the vehicle. */
export function miniMap(opts: {
  at: [number, number];
  bearing: number;
  trail: [number, number][];
  route: [number, number][] | null;
  radius: number;
  /** Metres from the vehicle to the circle's edge. */
  spanM: number;
}) {
  const k = opts.radius / opts.spanM;
  const line = (ps: [number, number][]) =>
    ps
      .map((p) => {
        const v = toVehicle(toLocal(p, opts.at), opts.bearing);
        return `${(v.right * k).toFixed(1)},${(-v.ahead * k).toFixed(1)}`;
      })
      .join(' ');
  return {
    trail: opts.trail.length > 1 ? line(opts.trail) : null,
    route: opts.route && opts.route.length > 1 ? line(opts.route) : null,
  };
}
