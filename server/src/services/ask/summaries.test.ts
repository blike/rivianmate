import { describe, expect, it } from 'vitest';
import {
  type ChargeFacts,
  type DriveFacts,
  batteryHealth,
  chargingStats,
  driveStats,
  filterCharges,
  filterDrives,
  listCharges,
  listDrives,
  localCalendar,
  modeShares,
  tirePressure,
  weekOf,
} from './summaries.js';

const MILES = { distance: 'mi', temperature: 'F' } as const;
const KM = { distance: 'km', temperature: 'C' } as const;
const NEW_YORK = localCalendar('America/New_York');
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };

const drive = (startedAt: string, over: Partial<DriveFacts> = {}): DriveFacts => ({
  id: 1,
  startedAt: new Date(startedAt),
  endedAt: new Date(Date.parse(startedAt) + 30 * 60_000),
  distanceKm: 16.09344,
  startBattery: 80,
  endBattery: 76,
  batteryCapacityKwh: 100,
  modes: [{ mode: 'everyday', share: 1 }],
  outsideTempC: 10,
  elevationGainM: 100,
  elevationLossM: 40,
  ...over,
});

const charge = (startedAt: string, over: Partial<ChargeFacts> = {}): ChargeFacts => ({
  id: 1,
  startedAt: new Date(startedAt),
  energyKwh: 20,
  energyEstimated: false,
  cost: null,
  estimatedCost: null,
  currency: null,
  isHome: true,
  ...over,
});

describe('finding places', () => {
  const place = (name: string, isHome = false, address: string | null = null) => ({
    name,
    address,
    isHome,
  });
  const ending = (end: ReturnType<typeof place>) => ({
    ...drive('2026-11-05T15:00:00Z'),
    personal: { from: null, to: end, driver: null },
  });
  const drives = [
    ending(place('Casa', true)),
    ending(place('The Home Depot')),
    ending(place('Oak St', false, '12 Homestead Rd')),
  ];
  const found = (to_place: string) =>
    filterDrives(drives, { to_place }).map((d) => d.personal!.to!.name);

  it('takes home as home, not as part of another name', () => {
    expect(found('home')).toEqual(['Casa']);
    expect(found('Casa (home)')).toEqual(['Casa']);
    expect(found('home depot')).toEqual(['The Home Depot']);
    expect(found('homestead')).toEqual(['Oak St']);
    const charges = [charge('2026-11-05T15:00:00Z', { place: 'Casa' })].concat(
      charge('2026-11-06T15:00:00Z', { place: 'EVgo, Homewood', isHome: false }),
    );
    expect(filterCharges(charges, 'home').map((c) => c.place)).toEqual(['Casa']);
    expect(filterCharges(charges, 'homewood').map((c) => c.place)).toEqual(['EVgo, Homewood']);
  });
});

describe('driveStats', () => {
  it('adds up drives in the units chosen', () => {
    const rows = [drive('2026-11-05T15:00:00Z'), drive('2026-11-06T15:00:00Z')];
    expect(driveStats(rows, NOVEMBER, 'none', MILES, NEW_YORK).groups).toEqual([
      {
        group: 'all',
        drives: 2,
        distance: 20,
        minutes: 60,
        energy_used: 8,
        efficiency: 2.5,
        drives_with_efficiency: 2,
        average_outside_temperature: 50,
        drives_with_elevation: 2,
        elevation_climbed: 656,
        elevation_descended: 262,
      },
    ]);
    expect(driveStats(rows, NOVEMBER, 'none', KM, NEW_YORK).groups[0]).toMatchObject({
      distance: 32.2,
      efficiency: 24.85,
    });
  });

  it('counts a drive on the day it was where the user is', () => {
    // 11 PM on Nov 30 and 1 AM on Dec 1 in New York are both Dec 1 in UTC.
    const rows = [drive('2026-12-01T04:00:00Z'), drive('2026-12-01T06:00:00Z')];
    expect(driveStats(rows, NOVEMBER, 'none', MILES, NEW_YORK).groups[0]!.drives).toBe(1);
  });

  it('leaves out drives the app hides, and drives without energy from efficiency', () => {
    const rows = [
      drive('2026-11-05T15:00:00Z'),
      drive('2026-11-05T16:00:00Z', { distanceKm: 0.05 }),
      drive('2026-11-05T17:00:00Z', { endedAt: null }),
      drive('2026-11-05T18:00:00Z', { endBattery: 80 }),
    ];
    expect(driveStats(rows, NOVEMBER, 'none', MILES, NEW_YORK).groups[0]).toMatchObject({
      drives: 2,
      distance: 20,
      efficiency: 2.5,
      drives_with_efficiency: 1,
    });
  });

  it('leaves energy with no distance out of efficiency', () => {
    const rows = [
      drive('2026-11-05T15:00:00Z'),
      drive('2026-11-05T18:00:00Z', { distanceKm: null }),
    ];
    expect(driveStats(rows, NOVEMBER, 'none', MILES, NEW_YORK).groups[0]).toMatchObject({
      drives: 2,
      energy_used: 8,
      efficiency: 2.5,
      drives_with_efficiency: 1,
    });
  });

  it('leaves hops too short to measure out of efficiency, and unknown energy blank', () => {
    const hop = drive('2026-11-05T18:00:00Z', { distanceKm: 0.5, endBattery: 79 });
    const rows = [drive('2026-11-05T15:00:00Z'), hop];
    expect(driveStats(rows, NOVEMBER, 'none', MILES, NEW_YORK).groups[0]).toMatchObject({
      energy_used: 5,
      efficiency: 2.5,
      drives_with_efficiency: 1,
    });
    const options = { sort: 'least_efficient', minDistance: 0, limit: 5 } as const;
    expect(listDrives(rows, NOVEMBER, options, MILES, NEW_YORK).result.drives).toHaveLength(1);
    const unknown = [drive('2026-11-05T15:00:00Z', { endBattery: null })];
    expect(
      driveStats(unknown, NOVEMBER, 'none', MILES, NEW_YORK).groups[0]!.energy_used,
    ).toBeNull();
  });

  it('groups by period and mode', () => {
    const rows = [
      drive('2026-11-02T15:00:00Z'),
      drive('2026-11-08T15:00:00Z', { modes: [] }),
      drive('2026-11-09T15:00:00Z', { modes: [{ mode: 'distance', share: 1 }] }),
      drive('2026-11-09T16:00:00Z', { modes: [{ mode: 'off_road_auto', share: 1 }] }),
    ];
    const names = (group: 'week' | 'month' | 'drive_mode') =>
      driveStats(rows, NOVEMBER, group, MILES, NEW_YORK).groups.map((g) => [g.group, g.drives]);
    expect(names('week')).toEqual([
      ['week of 2026-11-02', 2],
      ['week of 2026-11-09', 2],
    ]);
    expect(names('month')).toEqual([['2026-11', 4]]);
    expect(names('drive_mode')).toEqual([
      ['All-Purpose', 1],
      ['Conserve', 1],
      ['Off Road Auto', 1],
      ['unknown', 1],
    ]);
  });

  it('shares a drive whose mode changed between its modes, and out of efficiency', () => {
    const mixed = drive('2026-11-10T15:00:00Z', {
      modes: [
        { mode: 'everyday', share: 0.1 },
        { mode: 'distance', share: 0.9 },
      ],
    });
    const rows = [drive('2026-11-02T15:00:00Z'), mixed];
    const { groups } = driveStats(rows, NOVEMBER, 'drive_mode', MILES, NEW_YORK);
    expect(groups).toMatchObject([
      { group: 'All-Purpose', drives: 2, distance: 11, minutes: 33, drives_with_efficiency: 1 },
      { group: 'Conserve', drives: 1, distance: 9, minutes: 27, efficiency: null },
    ]);
    const options = { sort: 'newest', minDistance: 0, limit: 1 } as const;
    expect(listDrives(rows, NOVEMBER, options, MILES, NEW_YORK).result.drives[0]!.drive_mode).toBe(
      'All-Purpose + Conserve',
    );
  });

  it('groups by net climb per distance, downhill first, with the height climbed', () => {
    const climb = (elevationGainM: number | null, elevationLossM: number | null) =>
      drive('2026-11-05T15:00:00Z', { elevationGainM, elevationLossM });
    // Ten miles each: 60 m up overall is about 20 ft/mi.
    const rows = [climb(100, 40), climb(10, 300), climb(50, 48), climb(null, null)];
    const { groups } = driveStats(rows, NOVEMBER, 'net_climb', MILES, NEW_YORK);
    expect(groups.map((g) => [g.group, 'elevation_climbed' in g && g.elevation_climbed])).toEqual([
      ['steeper downhill (over 50 ft/mi)', 33],
      ['about level (within 15 ft/mi)', 164],
      ['uphill (15 to 50 ft/mi)', 328],
      ['unknown', null],
    ]);
    // A total that leaves drives out says how many it covers.
    expect(driveStats(rows, NOVEMBER, 'none', MILES, NEW_YORK).groups[0]).toMatchObject({
      drives: 4,
      drives_with_elevation: 3,
    });
    const options = { sort: 'most_climbing', minDistance: 0, limit: 5 } as const;
    const listed = listDrives(rows, NOVEMBER, options, KM, NEW_YORK).result;
    expect(listed.drives.map((d) => d.elevation_climbed)).toEqual([100, 50, 10]);
    expect(listed.units.elevation).toBe('m');
  });

  it('groups by outside temperature, coldest first and unknown last', () => {
    const rows = [
      drive('2026-11-02T15:00:00Z', { outsideTempC: null }),
      drive('2026-11-03T15:00:00Z', { outsideTempC: 3.4 }),
      drive('2026-11-04T15:00:00Z', { outsideTempC: -7 }),
      drive('2026-11-05T15:00:00Z', { outsideTempC: -20 }),
    ];
    const names = (units: typeof MILES | typeof KM) =>
      driveStats(rows, NOVEMBER, 'outside_temperature', units, NEW_YORK).groups.map((g) => [
        g.group,
        g.average_outside_temperature,
      ]);
    expect(names(MILES)).toEqual([
      ['-10 to -1 °F', -4],
      ['10 to 19 °F', 19],
      ['30 to 39 °F', 38],
      ['unknown', null],
    ]);
    expect(names(KM).map(([name]) => name)).toEqual([
      '-20 to -16 °C',
      '-10 to -6 °C',
      '0 to 4 °C',
      'unknown',
    ]);
  });

  it('refuses a grouping too long to be a summary', () => {
    const rows = Array.from({ length: 101 }, (_, i) =>
      drive(new Date(Date.UTC(2026, 0, 1 + i, 15)).toISOString()),
    );
    const year = { from: '2026-01-01', to: '2026-12-31' };
    expect(() => driveStats(rows, year, 'day', MILES, NEW_YORK)).toThrow(/101 groups/);
    expect(driveStats(rows, year, 'month', MILES, NEW_YORK).groups).toHaveLength(4);
  });
});

describe('listCharges', () => {
  const rows = [
    charge('2026-11-05T15:00:00Z', { id: 7, energyKwh: 60, cost: 9, currency: 'USD' }),
    charge('2026-11-06T15:00:00Z', {
      id: 8,
      energyKwh: 30,
      estimatedCost: 12,
      currency: 'USD',
      isHome: false,
    }),
    charge('2026-11-07T15:00:00Z', { id: 9, energyKwh: null }),
    charge('2026-12-20T15:00:00Z', { id: 10 }),
  ];
  const list = (sort: 'newest' | 'oldest' | 'most_energy' | 'most_expensive', from = rows) =>
    listCharges(from, NOVEMBER, { sort, limit: 2 }, NEW_YORK);

  it('sorts and limits, and names the records apart from the result', () => {
    const { records, result } = list('newest');
    expect(records).toEqual([
      { id: 9, startedAt: '2026-11-07T15:00:00.000Z' },
      { id: 8, startedAt: '2026-11-06T15:00:00.000Z' },
    ]);
    expect(result.matching_charges).toBe(3);
    expect(result.charges[1]).toMatchObject({
      home_or_away: 'away',
      cost: 12,
      cost_is_estimate: true,
    });
    expect(result.charges[1]).not.toHaveProperty('id');
    expect(result.charges[1]).not.toHaveProperty('start_time');
    expect(list('oldest').records.map((r) => r.id)).toEqual([7, 8]);
  });

  it('ranks only charges with the figure, and never costs across currencies', () => {
    expect(list('most_energy').records.map((r) => r.id)).toEqual([7, 8]);
    expect(list('most_energy').result.matching_charges).toBe(2);
    expect(list('most_expensive').records.map((r) => r.id)).toEqual([8, 7]);
    const abroad = charge('2026-11-08T15:00:00Z', { cost: 90, currency: 'SEK' });
    expect(() => list('most_expensive', [...rows, abroad])).toThrow('different currencies');
  });
});

describe('listDrives', () => {
  const rows = [
    drive('2026-11-05T12:00:00Z', { endBattery: 70 }),
    drive('2026-11-06T18:00:00Z', { distanceKm: 40 }),
    drive('2026-11-07T23:30:00Z', { endBattery: 80 }),
  ];
  const list = (sort: 'newest' | 'longest' | 'least_efficient', units: typeof MILES | typeof KM) =>
    listDrives(rows, NOVEMBER, { sort, minDistance: 0, limit: 2 }, units, NEW_YORK).result;

  it('sorts, limits and says how many there were', () => {
    expect(list('newest', MILES)).toMatchObject({
      matching_drives: 3,
      drives: [
        { date: '2026-11-07', part_of_day: 'evening', efficiency: null },
        { date: '2026-11-06', part_of_day: 'afternoon' },
      ],
    });
    expect(list('longest', MILES).drives[0]!.date).toBe('2026-11-06');
  });

  it('ranks efficiency the same way in either unit, skipping drives without it', () => {
    for (const units of [MILES, KM]) {
      const result = list('least_efficient', units);
      expect(result.matching_drives).toBe(2);
      expect(result.drives[0]!.date).toBe('2026-11-05');
    }
  });
});

describe('tirePressure', () => {
  it('gives each tire by period, in the unit chosen, with the temperature', () => {
    const at = (iso: string, avg: number) => ({
      bucket: Date.parse(iso),
      avg,
      min: avg - 0.1,
      max: avg + 0.1,
    });
    const steady = [at('2026-11-05T15:00:00Z', 3)];
    const series = {
      // The first reading is still October 31 in New York.
      front_left: [
        at('2026-11-01T02:00:00Z', 9),
        at('2026-11-05T15:00:00Z', 3),
        at('2026-11-05T16:00:00Z', 2.8),
      ],
      front_right: steady,
      rear_left: steady,
      rear_right: [],
    };
    const result = (units: typeof MILES | typeof KM) =>
      tirePressure(series, [drive('2026-11-05T15:00:00Z')], NOVEMBER, 'month', units, NEW_YORK)
        .groups;
    expect(result(KM)).toMatchObject([
      {
        group: '2026-11',
        average_outside_temperature: 10,
        front_left_average: 2.9,
        front_left_lowest: 2.7,
        front_left_highest: 3.1,
      },
    ]);
    expect(result(KM)[0]).not.toHaveProperty('rear_right_average');
    expect(result(MILES)[0]).toMatchObject({ front_right_average: 43.5 });
  });
});

describe('chargingStats', () => {
  it('keeps recorded, estimated and unknown costs apart', () => {
    const rows = [
      charge('2026-11-05T15:00:00Z', { estimatedCost: 6.6, currency: 'USD' }),
      charge('2026-11-06T15:00:00Z', { cost: 15.5, currency: 'USD', isHome: false }),
      charge('2026-11-07T15:00:00Z', { energyKwh: null, isHome: false }),
    ];
    const { groups, units } = chargingStats(rows, NOVEMBER, 'home_away', NEW_YORK);
    expect(units.currency).toBe('USD');
    expect(groups).toMatchObject([
      { group: 'away', charges: 2, recorded_cost: 15.5, estimated_cost: null },
      { group: 'home', charges: 1, recorded_cost: null, estimated_cost: 6.6 },
    ]);
    expect(groups[0]).toMatchObject({ charges_without_cost: 1, charges_without_energy: 1 });
  });

  it('never adds two currencies together', () => {
    const rows = [
      charge('2026-11-05T15:00:00Z', { cost: 10, currency: 'USD' }),
      charge('2026-11-06T15:00:00Z', { cost: 10, currency: 'CAD' }),
    ];
    expect(chargingStats(rows, NOVEMBER, 'none', NEW_YORK).groups).toMatchObject([
      { group: 'all (CAD)', recorded_cost: 10 },
      { group: 'all (USD)', recorded_cost: 10 },
    ]);
  });
});

describe('modeShares', () => {
  const startedAt = new Date('2026-11-05T15:00:00Z');
  const endedAt = new Date('2026-11-05T15:10:00Z');
  const at = (minute: number, mode: string) => ({
    at: startedAt.getTime() + minute * 60_000,
    mode,
  });

  it('splits by the time in each mode, with changes outside the drive left out', () => {
    const changes = [at(-5, 'sport'), at(1, 'distance'), at(6, 'everyday'), at(12, 'towing')];
    expect(modeShares({ startedAt, endedAt, driveMode: 'everyday' }, changes)).toEqual([
      { mode: 'everyday', share: 0.5 },
      { mode: 'distance', share: 0.5 },
    ]);
  });

  it('is empty when no mode was recorded', () => {
    expect(modeShares({ startedAt, endedAt, driveMode: null }, [at(1, 'sport')])).toEqual([]);
  });
});

describe('batteryHealth', () => {
  const at = (day: string, kwh: number) => ({ at: new Date(`${day}T15:00:00Z`), kwh });

  it('holds each value until the next, so a month without a change still has one', () => {
    const result = batteryHealth(
      at('2026-09-10', 88),
      [at('2026-10-20', 87.5), at('2026-12-03', 87.24), at('2026-12-04', 0)],
      { from: '2026-10-01', to: '2026-12-31' },
      '2026-12-25',
      NEW_YORK,
    );
    expect(result.first).toEqual({ date: '2026-10-01', capacity: 88 });
    expect(result.latest).toEqual({ date: '2026-12-25', capacity: 87.2 });
    expect(result.end_of_each_month).toEqual([
      { month: '2026-10', capacity: 87.5 },
      { month: '2026-11', capacity: 87.5 },
      { month: '2026-12', capacity: 87.2 },
    ]);
  });

  it('starts at the first reading, and is empty with none', () => {
    const range = { from: '2026-01-01', to: '2026-10-31' };
    const some = batteryHealth(null, [at('2026-10-05', 88)], range, '2026-12-25', NEW_YORK);
    expect(some.first).toEqual({ date: '2026-10-05', capacity: 88 });
    expect(some.end_of_each_month).toHaveLength(1);
    expect(batteryHealth(null, [], range, '2026-12-25', NEW_YORK)).toMatchObject({
      first: null,
      latest: null,
      end_of_each_month: [],
    });
  });
});

it('starts weeks on Monday', () => {
  expect(weekOf('2026-11-01')).toBe('2026-10-26');
  expect(weekOf('2026-11-02')).toBe('2026-11-02');
});
