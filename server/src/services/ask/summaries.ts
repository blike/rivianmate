/**
 * The figures the assistant can ask for. Places and names are in the rows only
 * where the user includes them; coordinates never are. Pure, so they can be
 * tested.
 */
import type { UnitPreferences } from '../../api-types.js';
import { unitConversions } from '../../units.js';
import { driveEnergyKwh, isListedDrive } from '../drive-metrics.js';
import type { SeriesBucket } from '../state-history.js';

const DAY_MS = 86_400_000;
/** More groups than this is a list, not a summary. */
export const MAX_GROUPS = 100;
/**
 * Shorter drives say little about efficiency, as the battery reads in whole
 * percents. The same limit as the History page's.
 */
const MIN_EFFICIENCY_KM = 1;

/** A mistake in what was asked for, worded for the model to correct. */
export class AskToolError extends Error {}

export interface DateRange {
  /** YYYY-MM-DD in the user's time zone, both included. */
  from: string;
  to: string;
}

export interface DriveFacts {
  id: number;
  startedAt: Date;
  endedAt: Date | null;
  distanceKm: number | null;
  startBattery: number | null;
  endBattery: number | null;
  batteryCapacityKwh: number | null;
  /** The modes it was driven in, in order, each with its part of the time (0–1). */
  modes: readonly { mode: string; share: number }[];
  /** Average outside temperature over the drive. */
  outsideTempC: number | null;
  elevationGainM: number | null;
  elevationLossM: number | null;
  /** Only when the user includes places and names. */
  personal?: { from: PlaceFacts | null; to: PlaceFacts | null; driver: string | null };
}

export interface PlaceFacts {
  name: string;
  address: string | null;
  /** Home, whatever name it's saved under. */
  isHome: boolean;
}

/** Text to find in a drive's places and driver. */
export interface DriveFilter {
  from_place?: string;
  to_place?: string;
  driver?: string;
}

export interface ChargeFacts {
  id: number;
  startedAt: Date;
  energyKwh: number | null;
  /** The energy is worked out from the battery gained, not reported. */
  energyEstimated: boolean;
  cost: number | null;
  estimatedCost: number | null;
  currency: string | null;
  isHome: boolean;
  /** Only when the user includes places and names. */
  place?: string;
}

export type DriveGroup =
  | 'none'
  | 'day'
  | 'week'
  | 'month'
  | 'drive_mode'
  | 'outside_temperature'
  | 'net_climb'
  | 'start_place'
  | 'end_place'
  | 'driver';
export type ChargeGroup = 'none' | 'day' | 'week' | 'month' | 'home_away' | 'place';

const contains = (text: string | null | undefined, wanted: string) =>
  text?.toLowerCase().includes(wanted.trim().toLowerCase()) ?? false;

/** "Home" is home, not The Home Depot; any other text can be part of a name or address. */
function matchesPlace(
  place: { name: string | null; address: string | null; isHome: boolean },
  asked: string,
): boolean {
  // Saved places are listed to the model as "Casa (home)".
  const wanted = asked.trim().replace(/ \(home\)$/i, '');
  if (wanted.toLowerCase() === 'home') {
    return place.isHome || place.name?.trim().toLowerCase() === 'home';
  }
  return contains(place.name, wanted) || contains(place.address, wanted);
}

const atPlace = (place: PlaceFacts | null | undefined, wanted: string | undefined) =>
  !wanted || (place != null && matchesPlace(place, wanted));

/** The charges at the place asked for. */
export const filterCharges = (
  rows: readonly ChargeFacts[],
  place: string | undefined,
): ChargeFacts[] =>
  rows.filter(
    (c) =>
      !place || matchesPlace({ name: c.place ?? null, address: null, isHome: c.isHome }, place),
  );

/** The drives between the places, and by the driver, asked for. */
export function filterDrives(rows: readonly DriveFacts[], filter: DriveFilter): DriveFacts[] {
  return rows.filter(
    ({ personal }) =>
      atPlace(personal?.from, filter.from_place) &&
      atPlace(personal?.to, filter.to_place) &&
      (!filter.driver || contains(personal?.driver, filter.driver)),
  );
}

/** Places listed when grouping by them, the most visited first. */
const MAX_PLACES = 40;

/** The largest groups first, as there can be any number of places. */
function largest<T>(groups: [string, T[]][]): { shown: [string, T[]][]; left_out: number } {
  const sorted = [...groups].sort(([, a], [, b]) => b.length - a.length);
  return { shown: sorted.slice(0, MAX_PLACES), left_out: Math.max(0, sorted.length - MAX_PLACES) };
}

export function round(value: number | null, digits: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Reads instants as calendar days and hours in a zone. */
export function localCalendar(zone: string) {
  // en-CA writes dates as YYYY-MM-DD.
  const days = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const hours = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour: 'numeric',
    hourCycle: 'h23',
  });
  const times = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
  });
  return {
    day: (at: Date) => days.format(at),
    hour: (at: Date) => Number(hours.format(at)),
    time: (at: Date) => times.format(at),
  };
}

export type LocalCalendar = ReturnType<typeof localCalendar>;

/** The Monday of a YYYY-MM-DD date's week. */
export function weekOf(day: string): string {
  const at = Date.parse(`${day}T00:00:00Z`);
  const sinceMonday = (new Date(at).getUTCDay() + 6) % 7;
  return new Date(at - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}

/** Instants wide enough to hold the range's days in any time zone. */
export function rangeBounds(range: DateRange): { from: Date; to: Date } {
  return {
    from: new Date(Date.parse(`${range.from}T00:00:00Z`) - DAY_MS),
    to: new Date(Date.parse(`${range.to}T00:00:00Z`) + 2 * DAY_MS),
  };
}

const within = (day: string, range: DateRange) => day >= range.from && day <= range.to;

function periodKey(day: string, group: string): string {
  if (group === 'day') return day;
  if (group === 'week') return `week of ${weekOf(day)}`;
  if (group === 'month') return day.slice(0, 7);
  return 'all';
}

function grouped<T>(
  rows: readonly T[],
  key: (row: T) => string,
  max = MAX_GROUPS,
): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  if (groups.size > max) {
    throw new AskToolError(
      `That makes ${groups.size} groups; ask for a shorter range or a longer period`,
    );
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

const sum = (values: readonly (number | null)[]) =>
  values.reduce<number>((total, v) => total + (v ?? 0), 0);

const driveKwh = (d: DriveFacts) =>
  driveEnergyKwh(d.startBattery, d.endBattery, d.batteryCapacityKwh);

/** mi/kWh in miles, kWh/100 km in kilometres, as the app shows it. */
function efficiency(km: number, kwh: number, units: UnitPreferences): number | null {
  if (!(km > 0) || !(kwh > 0)) return null;
  const u = unitConversions(units);
  return round(u.miles ? u.distance(km)! / kwh : (kwh / km) * 100, 2);
}

export function unitNames(units: UnitPreferences) {
  const u = unitConversions(units);
  return {
    distance: u.distanceUnit,
    energy: 'kWh',
    efficiency: u.miles ? 'mi/kWh (higher is better)' : 'kWh/100 km (lower is better)',
    outside_temperature: u.fahrenheit ? '°F' : '°C',
    elevation: u.elevationUnit,
  };
}

const EFFICIENCY_NOTE =
  'Energy and efficiency are estimated from the battery percentage used. Efficiency covers only drives of at least 1 km (0.6 mi) where that is known.';

/** Whole degrees: all the comparison needs. */
const outsideTemp = (c: number | null, units: UnitPreferences) =>
  round(unitConversions(units).temperature(c), 0);

/** Mean of the drives' temperatures, each counting for its distance. */
function averageTempC(drives: readonly DriveFacts[]): number | null {
  const known = drives.filter((d) => d.outsideTempC != null && (d.distanceKm ?? 0) > 0);
  const km = sum(known.map((d) => d.distanceKm));
  return km > 0 ? sum(known.map((d) => d.outsideTempC! * d.distanceKm!)) / km : null;
}

/** Height gained less height lost, per distance, as on the History page. */
function netClimb(d: DriveFacts, units: UnitPreferences): number | null {
  if (d.elevationGainM == null || d.elevationLossM == null) return null;
  if (d.distanceKm == null || d.distanceKm < MIN_EFFICIENCY_KM) return null;
  const u = unitConversions(units);
  return u.elevation(d.elevationGainM - d.elevationLossM)! / u.distance(d.distanceKm)!;
}

/** How steep a drive was overall, most downhill first. */
function climbBand(d: DriveFacts, units: UnitPreferences): { start: number; name: string } {
  const climb = netClimb(d, units);
  if (climb == null) return { start: Infinity, name: 'unknown' };
  const { miles } = unitConversions(units);
  const [level, steep] = miles ? [15, 50] : [3, 10];
  const unit = miles ? 'ft/mi' : 'm/km';
  if (climb < -steep) return { start: 0, name: `steeper downhill (over ${steep} ${unit})` };
  if (climb < -level) return { start: 1, name: `downhill (${level} to ${steep} ${unit})` };
  if (climb <= level) return { start: 2, name: `about level (within ${level} ${unit})` };
  if (climb <= steep) return { start: 3, name: `uphill (${level} to ${steep} ${unit})` };
  return { start: 4, name: `steeper uphill (over ${steep} ${unit})` };
}

const elevation = (m: number | null, units: UnitPreferences) =>
  round(unitConversions(units).elevation(m), 0);

/** Null rather than zero when no drive has it, so it isn't read as flat. */
const totalElevation = (values: readonly (number | null)[], units: UnitPreferences) =>
  values.some((v) => v != null) ? elevation(sum(values), units) : null;

/** The ten-degree (°F) or five-degree (°C) band a drive's temperature is in. */
function tempBand(c: number | null, units: UnitPreferences): { start: number; name: string } {
  const degrees = outsideTemp(c, units);
  if (degrees == null) return { start: Infinity, name: 'unknown' };
  const width = units.temperature === 'F' ? 10 : 5;
  const start = Math.floor(degrees / width) * width;
  return { start, name: `${start} to ${start + width - 1} °${units.temperature}` };
}

/** A drive's km per kWh, whatever the units, so higher is always better. */
function kmPerKwh(d: DriveFacts): number | null {
  const kwh = driveKwh(d);
  if (kwh == null || d.distanceKm == null || d.distanceKm < MIN_EFFICIENCY_KM) return null;
  return d.distanceKm / kwh;
}

/** The finished drives the app lists that started in the range. */
function drivesIn(rows: readonly DriveFacts[], range: DateRange, calendar: LocalCalendar) {
  return rows
    .filter((d) => d.endedAt != null && isListedDrive(d.distanceKm))
    .map((d) => ({ ...d, day: calendar.day(d.startedAt) }))
    .filter((d) => within(d.day, range));
}

/** Rivian's names for the modes it calls something else in its data. */
const MODE_NAMES: Readonly<Record<string, string>> = {
  everyday: 'All-Purpose',
  distance: 'Conserve',
  off_road_snow_ice: 'Snow',
};

/** The mode's name in the vehicle, as the Grafana dashboards show it. */
function modeName(mode: string | null): string | null {
  if (!mode) return null;
  return (
    MODE_NAMES[mode] ??
    mode.replaceAll('_', ' ').replace(/(^| )[a-z]/g, (letter) => letter.toUpperCase())
  );
}

/** Where the changes after `at` begin, in a list in time order. */
function firstAfter(changes: readonly { at: number }[], at: number): number {
  let [low, high] = [0, changes.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (changes[middle]!.at > at) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * How a drive was split between modes: the one it started in, then each change
 * during it, as the Grafana dashboards read it. Empty when none was recorded.
 * `changes` are in time order.
 */
export function modeShares(
  drive: { startedAt: Date; endedAt: Date | null; driveMode: string | null },
  changes: readonly { at: number; mode: string }[],
): { mode: string; share: number }[] {
  if (!drive.driveMode || !drive.endedAt) return [];
  const [start, end] = [drive.startedAt.getTime(), drive.endedAt.getTime()];
  if (end <= start) return [{ mode: drive.driveMode, share: 1 }];
  const steps = [
    { at: start, mode: drive.driveMode },
    ...changes.slice(firstAfter(changes, start), firstAfter(changes, end - 1)),
  ];
  const shares = new Map<string, number>();
  steps.forEach(({ at, mode }, i) => {
    const part = ((steps[i + 1]?.at ?? end) - at) / (end - start);
    shares.set(mode, (shares.get(mode) ?? 0) + part);
  });
  return [...shares].map(([mode, share]) => ({ mode, share }));
}

const minutesOf = (d: DriveFacts) => (d.endedAt!.getTime() - d.startedAt.getTime()) / 60_000;

/** Totals by drive mode, sharing out a drive whose mode changed by time. */
function modeStats(drives: readonly DriveFacts[], range: DateRange, units: UnitPreferences) {
  const u = unitConversions(units);
  const parts = drives.flatMap((drive) =>
    drive.modes.length
      ? drive.modes.map(({ mode, share }) => ({ name: modeName(mode)!, share, drive }))
      : [{ name: 'unknown', share: 1, drive }],
  );
  return {
    ...range,
    units: unitNames(units),
    note: `${EFFICIENCY_NOTE} A drive whose mode changed counts in every mode it used, with its distance and minutes shared out by time, so the drives can add up to more than were made. Efficiency leaves those drives out.`,
    groups: grouped(parts, (p) => p.name).map(([name, inMode]) => {
      const measured = inMode
        .map((p) => p.drive)
        .filter((d) => d.modes.length <= 1 && kmPerKwh(d) != null);
      return {
        group: name,
        drives: inMode.length,
        distance: round(u.distance(sum(inMode.map((p) => (p.drive.distanceKm ?? 0) * p.share))), 1),
        minutes: round(sum(inMode.map((p) => minutesOf(p.drive) * p.share)), 0),
        efficiency: efficiency(
          sum(measured.map((d) => d.distanceKm)),
          sum(measured.map(driveKwh)),
          units,
        ),
        drives_with_efficiency: measured.length,
        average_outside_temperature: outsideTemp(averageTempC(inMode.map((p) => p.drive)), units),
      };
    }),
  };
}

export function driveStats(
  rows: readonly DriveFacts[],
  range: DateRange,
  group: DriveGroup,
  units: UnitPreferences,
  calendar: LocalCalendar,
) {
  const u = unitConversions(units);
  if (group === 'drive_mode') return modeStats(drivesIn(rows, range, calendar), range, units);
  const byPlace = group === 'start_place' || group === 'end_place';
  const key = (d: DriveFacts & { day: string }) => {
    if (group === 'start_place') return d.personal?.from?.name ?? 'unknown';
    if (group === 'end_place') return d.personal?.to?.name ?? 'unknown';
    if (group === 'driver') return d.personal?.driver ?? 'unknown';
    if (group === 'outside_temperature') return tempBand(d.outsideTempC, units).name;
    if (group === 'net_climb') return climbBand(d, units).name;
    return periodKey(d.day, group);
  };
  const all = grouped(drivesIn(rows, range, calendar), key, byPlace ? Infinity : undefined);
  const { shown: groups, left_out } = byPlace ? largest(all) : { shown: all, left_out: 0 };
  if (group === 'outside_temperature') {
    // Coldest first; by name, -10 would come after 0.
    const start = ([, drives]: (typeof groups)[number]) =>
      tempBand(drives[0]!.outsideTempC, units).start;
    groups.sort((a, b) => start(a) - start(b));
  }
  if (group === 'net_climb') {
    const start = ([, drives]: (typeof groups)[number]) => climbBand(drives[0]!, units).start;
    groups.sort((a, b) => start(a) - start(b));
  }
  return {
    ...range,
    units: unitNames(units),
    note: `${EFFICIENCY_NOTE} Elevation adds up only the drives_with_elevation.`,
    ...(left_out ? { less_visited_places_left_out: left_out } : {}),
    groups: groups.map(([name, drives]) => {
      const measured = drives.filter((d) => kmPerKwh(d) != null);
      const energy = drives.map(driveKwh);
      return {
        group: name,
        drives: drives.length,
        distance: round(u.distance(sum(drives.map((d) => d.distanceKm))), 1),
        minutes: round(sum(drives.map(minutesOf)), 0),
        // Unknown for every drive isn't the same as none used.
        energy_used: energy.some((kwh) => kwh != null) ? round(sum(energy), 1) : null,
        efficiency: efficiency(
          sum(measured.map((d) => d.distanceKm)),
          sum(measured.map(driveKwh)),
          units,
        ),
        drives_with_efficiency: measured.length,
        average_outside_temperature: outsideTemp(averageTempC(drives), units),
        drives_with_elevation: drives.filter((d) => d.elevationGainM != null).length,
        elevation_climbed: totalElevation(
          drives.map((d) => d.elevationGainM),
          units,
        ),
        elevation_descended: totalElevation(
          drives.map((d) => d.elevationLossM),
          units,
        ),
      };
    }),
  };
}

export const DRIVE_SORTS = [
  'newest',
  'oldest',
  'longest',
  'most_efficient',
  'least_efficient',
  'coldest',
  'warmest',
  'most_climbing',
] as const;
export type DriveSort = (typeof DRIVE_SORTS)[number];

/** Morning, afternoon or evening: enough to tell drives apart without exact times. */
function partOfDay(hour: number): string {
  if (hour < 5) return 'night';
  if (hour < 12) return 'morning';
  return hour < 18 ? 'afternoon' : 'evening';
}

/** The drives to list, and how many there were to choose from. */
function pickDrives(
  rows: readonly DriveFacts[],
  range: DateRange,
  options: { sort: DriveSort; minDistance: number; limit: number },
  units: UnitPreferences,
  calendar: LocalCalendar,
) {
  const u = unitConversions(units);
  const matching = drivesIn(rows, range, calendar).filter(
    (d) => (u.distance(d.distanceKm) ?? 0) >= options.minDistance,
  );
  // Only drives with the figure they're ranked by.
  const ranked: Partial<Record<DriveSort, (d: DriveFacts) => number | null>> = {
    most_efficient: kmPerKwh,
    least_efficient: kmPerKwh,
    coldest: (d) => d.outsideTempC,
    warmest: (d) => d.outsideTempC,
    most_climbing: (d) => d.elevationGainM,
  };
  const figure = ranked[options.sort];
  const candidates = figure ? matching.filter((d) => figure(d) != null) : matching;
  const order: Record<DriveSort, (a: DriveFacts, b: DriveFacts) => number> = {
    newest: (a, b) => b.startedAt.getTime() - a.startedAt.getTime(),
    oldest: (a, b) => a.startedAt.getTime() - b.startedAt.getTime(),
    longest: (a, b) => (b.distanceKm ?? 0) - (a.distanceKm ?? 0),
    most_efficient: (a, b) => kmPerKwh(b)! - kmPerKwh(a)!,
    least_efficient: (a, b) => kmPerKwh(a)! - kmPerKwh(b)!,
    coldest: (a, b) => a.outsideTempC! - b.outsideTempC!,
    warmest: (a, b) => b.outsideTempC! - a.outsideTempC!,
    most_climbing: (a, b) => b.elevationGainM! - a.elevationGainM!,
  };
  return {
    matching: candidates.length,
    picked: [...candidates].sort(order[options.sort]).slice(0, options.limit),
  };
}

/** Drives one by one, and which they were: `records` is for the page, not the model. */
export function listDrives(
  rows: readonly DriveFacts[],
  range: DateRange,
  options: { sort: DriveSort; minDistance: number; limit: number },
  units: UnitPreferences,
  calendar: LocalCalendar,
) {
  const u = unitConversions(units);
  const { matching, picked } = pickDrives(rows, range, options, units, calendar);
  return {
    records: recordsOf(picked),
    result: {
      ...range,
      units: unitNames(units),
      note: EFFICIENCY_NOTE,
      matching_drives: matching,
      drives: picked.map((d) => ({
        date: d.day,
        part_of_day: partOfDay(calendar.hour(d.startedAt)),
        ...(d.personal
          ? {
              start_time: calendar.time(d.startedAt),
              from: d.personal.from?.name ?? null,
              from_address: d.personal.from?.address ?? null,
              to: d.personal.to?.name ?? null,
              to_address: d.personal.to?.address ?? null,
              driver: d.personal.driver,
            }
          : {}),
        distance: round(u.distance(d.distanceKm), 1),
        minutes: round(minutesOf(d), 0),
        energy_used: round(driveKwh(d), 2),
        efficiency: kmPerKwh(d) == null ? null : efficiency(d.distanceKm!, driveKwh(d)!, units),
        drive_mode: d.modes.map((m) => modeName(m.mode)).join(' + ') || null,
        outside_temperature: outsideTemp(d.outsideTempC, units),
        elevation_climbed: elevation(d.elevationGainM, units),
        elevation_descended: elevation(d.elevationLossM, units),
      })),
    },
  };
}

const recordsOf = (rows: readonly { id: number; startedAt: Date }[]) =>
  rows.map(({ id, startedAt }) => ({ id, startedAt: startedAt.toISOString() }));

export const CHARGE_SORTS = ['newest', 'oldest', 'most_energy', 'most_expensive'] as const;
export type ChargeSort = (typeof CHARGE_SORTS)[number];

/** Charges one by one, and which they were: `records` is for the page, not the model. */
export function listCharges(
  rows: readonly ChargeFacts[],
  range: DateRange,
  options: { sort: ChargeSort; limit: number },
  calendar: LocalCalendar,
) {
  const inRange = rows
    .map((c) => ({ ...c, day: calendar.day(c.startedAt) }))
    .filter((c) => within(c.day, range));
  const cost = (c: ChargeFacts) => c.cost ?? c.estimatedCost;
  const currencies = new Set(inRange.flatMap((c) => c.currency ?? []));
  if (options.sort === 'most_expensive' && currencies.size > 1) {
    throw new AskToolError(
      "These charges are in different currencies, so their costs can't be ranked. Sort by most_energy or newest",
    );
  }
  // Only charges with the figure they're ranked by.
  const ranked: Partial<Record<ChargeSort, (c: ChargeFacts) => number | null>> = {
    most_energy: (c) => c.energyKwh,
    most_expensive: cost,
  };
  const figure = ranked[options.sort];
  const candidates = figure ? inRange.filter((c) => figure(c) != null) : inRange;
  const at = (c: ChargeFacts) => c.startedAt.getTime();
  const picked = [...candidates]
    .sort((a, b) =>
      figure ? figure(b)! - figure(a)! : options.sort === 'oldest' ? at(a) - at(b) : at(b) - at(a),
    )
    .slice(0, options.limit);
  return {
    records: recordsOf(picked),
    result: {
      ...range,
      units: { energy: 'kWh' },
      note: "cost_is_estimate means the cost is priced at the user's saved rate rather than recorded. energy_is_estimate means the energy is worked out from the battery gained.",
      matching_charges: candidates.length,
      charges: picked.map((c) => ({
        date: c.day,
        part_of_day: partOfDay(calendar.hour(c.startedAt)),
        ...(c.place == null ? {} : { start_time: calendar.time(c.startedAt), place: c.place }),
        home_or_away: c.isHome ? 'home' : 'away',
        energy_added: round(c.energyKwh, 1),
        energy_is_estimate: c.energyEstimated,
        cost: round(cost(c), 2),
        currency: c.currency,
        cost_is_estimate: c.cost == null && c.estimatedCost != null,
      })),
    },
  };
}

export function chargingStats(
  rows: readonly ChargeFacts[],
  range: DateRange,
  group: ChargeGroup,
  calendar: LocalCalendar,
) {
  const inRange = rows
    .map((c) => ({ ...c, day: calendar.day(c.startedAt) }))
    .filter((c) => within(c.day, range));
  // Never added across currencies: each gets its own group.
  const currencies = new Set(inRange.flatMap((c) => c.currency ?? []));
  const nameOf = (c: (typeof inRange)[number]) => {
    if (group === 'home_away') return c.isHome ? 'home' : 'away';
    if (group === 'place') return c.place ?? 'unknown';
    return periodKey(c.day, group);
  };
  const all = grouped(
    inRange,
    (c) => (currencies.size > 1 ? `${nameOf(c)} (${c.currency ?? 'no cost'})` : nameOf(c)),
    group === 'place' ? Infinity : undefined,
  );
  const { shown: groups, left_out } =
    group === 'place' ? largest(all) : { shown: all, left_out: 0 };
  return {
    ...range,
    units: { energy: 'kWh', currency: currencies.size === 1 ? [...currencies][0]! : null },
    note: "recorded_cost is what was charged or entered. estimated_cost covers other charges, priced at the user's saved rates. Charges with neither are in charges_without_cost.",
    ...(left_out ? { less_visited_places_left_out: left_out } : {}),
    groups: groups.map(([name, charges]) => ({
      group: name,
      charges: charges.length,
      energy_added: round(sum(charges.map((c) => c.energyKwh)), 1),
      charges_with_estimated_energy: charges.filter((c) => c.energyEstimated).length,
      charges_without_energy: charges.filter((c) => c.energyKwh == null).length,
      recorded_cost: costOf(charges.map((c) => c.cost)),
      estimated_cost: costOf(charges.map((c) => c.estimatedCost)),
      charges_without_cost: charges.filter((c) => c.cost == null && c.estimatedCost == null).length,
    })),
  };
}

/** Null rather than zero when no charge has a cost, so it isn't read as free. */
function costOf(costs: readonly (number | null)[]): number | null {
  return costs.some((c) => c != null) ? round(sum(costs), 2) : null;
}

export type TirePosition = 'front_left' | 'front_right' | 'rear_left' | 'rear_right';
export type PeriodGroup = 'none' | 'day' | 'week' | 'month';

/** Each tire's pressure by period, beside how cold it was on the drives in it. */
export function tirePressure(
  series: Readonly<Record<TirePosition, readonly SeriesBucket[]>>,
  drives: readonly DriveFacts[],
  range: DateRange,
  group: PeriodGroup,
  units: UnitPreferences,
  calendar: LocalCalendar,
) {
  const u = unitConversions(units);
  const digits = u.miles ? 1 : 2;
  const pressure = (bar: number) => round(u.pressure(bar), digits);
  const readings = (Object.entries(series) as [TirePosition, readonly SeriesBucket[]][]).flatMap(
    ([tire, buckets]) =>
      buckets.map((b) => ({ ...b, tire, day: calendar.day(new Date(b.bucket)) })),
  );
  const temps = new Map(
    grouped(drivesIn(drives, range, calendar), (d) => periodKey(d.day, group)).map(
      ([name, inGroup]) => [name, outsideTemp(averageTempC(inGroup), units)],
    ),
  );
  const groups = grouped(
    readings.filter((r) => within(r.day, range)),
    (r) => periodKey(r.day, group),
  );
  return {
    ...range,
    units: { pressure: u.pressureUnit, outside_temperature: u.fahrenheit ? '°F' : '°C' },
    note: "Pressure falls as it gets colder (about 1 psi or 0.07 bar for each 10 °F or 6 °C) and rises while driving. A tire that drops while the others don't may be losing air. The recommended pressure isn't in this data: it's on the label in the driver's door frame. Outside temperature is the average on that period's drives.",
    groups: groups.map(([name, inGroup]) => ({
      group: name,
      average_outside_temperature: temps.get(name) ?? null,
      ...Object.fromEntries(
        (Object.keys(series) as TirePosition[]).flatMap((tire) => {
          const own = inGroup.filter((r) => r.tire === tire);
          if (own.length === 0) return [];
          return [
            [`${tire}_average`, pressure(sum(own.map((r) => r.avg)) / own.length)],
            [`${tire}_lowest`, pressure(Math.min(...own.map((r) => r.min)))],
            [`${tire}_highest`, pressure(Math.max(...own.map((r) => r.max)))],
          ];
        }),
      ),
    })),
  };
}

export interface CapacityChange {
  at: Date;
  kwh: number;
}

/** The month after a YYYY-MM one. */
function nextMonth(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
}

/**
 * The capacity Rivian reported at the end of each month in the range. Only
 * changes are recorded, so a value holds until the next one: `opening` is the
 * one held as the range begins.
 */
export function batteryHealth(
  opening: CapacityChange | null,
  changes: readonly CapacityChange[],
  range: DateRange,
  today: string,
  calendar: LocalCalendar,
) {
  const readings = [...(opening ? [opening] : []), ...changes]
    .filter((c) => c.kwh > 0 && c.kwh <= 500)
    .map((c) => ({ day: calendar.day(c.at), kwh: c.kwh }));
  const until = range.to < today ? range.to : today;
  const heldOn = (day: string) => readings.findLast((r) => r.day <= day)?.kwh ?? null;
  const firstIn = readings.find((r) => r.day >= range.from && r.day <= until);
  const startValue = heldOn(range.from);
  const start =
    startValue != null
      ? { date: range.from, capacity: round(startValue, 1) }
      : firstIn
        ? { date: firstIn.day, capacity: round(firstIn.kwh, 1) }
        : null;
  const months: { month: string; capacity: number | null }[] = [];
  if (start && start.date <= until) {
    for (let m = start.date.slice(0, 7); m <= until.slice(0, 7); m = nextMonth(m)) {
      const monthEnd = `${m}-31`;
      months.push({ month: m, capacity: round(heldOn(monthEnd < until ? monthEnd : until), 1) });
    }
  }
  return {
    ...range,
    units: { capacity: 'kWh' },
    note: "Usable battery capacity as Rivian estimates it. It reads lower in cold weather and recovers when it's warm, so a drop between seasons doesn't show wear. Only readings about a year apart, in similar weather, can show that: with less than a year in the range, say it's too early to tell.",
    first: start,
    latest: start ? { date: until, capacity: round(heldOn(until), 1) } : null,
    end_of_each_month: months.slice(-60),
  };
}
