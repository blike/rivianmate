import { describe, expect, it } from 'vitest';
import { HORIZON_Y, VIEW, buildScene, project, toLocal, toVehicle, trailBearing } from './hudScene';

describe('hud scene', () => {
  it('puts points ahead of the vehicle ahead, whatever its heading', () => {
    // 100 m east of a vehicle heading east is straight ahead.
    const v = toVehicle({ x: 100, y: 0 }, 90);
    expect(v.ahead).toBeCloseTo(100);
    expect(v.right).toBeCloseTo(0);
    // 100 m south of one heading east is to its right.
    expect(toVehicle({ x: 0, y: -100 }, 90).right).toBeCloseTo(100);
  });

  it('projects far ground toward the horizon, centred straight ahead', () => {
    const near = project(0, 10)!;
    const far = project(0, 10_000)!;
    expect(near.x).toBeCloseTo(VIEW.width / 2);
    expect(near.y).toBeGreaterThan(far.y);
    expect(far.y).toBeCloseTo(HORIZON_Y, 0);
  });

  it('takes the heading from the trail', () => {
    expect(
      trailBearing([
        [40, -105],
        [40.001, -105],
      ]),
    ).toBeCloseTo(0);
    expect(
      trailBearing([
        [40, -105],
        [40, -104.999],
      ]),
    ).toBeCloseTo(90);
    expect(trailBearing([[40, -105]])).toBeNull();
  });

  it('draws the road ahead and the destination standing on it', () => {
    const at: [number, number] = [40, -105];
    const route: [number, number][] = [at, [40.002, -105], [40.004, -105]];
    const scene = buildScene({ at, bearing: 0, route, destination: [40.004, -105] });
    expect(scene.road).not.toBeNull();
    expect(scene.marks).toHaveLength(1);
    expect(scene.marks[0]!.metres).toBeCloseTo(toLocal([40.004, -105], at).y, 0);
    // Behind the vehicle, nothing is marked.
    expect(buildScene({ at, bearing: 180, route, destination: [40.004, -105] }).marks).toHaveLength(
      0,
    );
  });
});
