/**
 * What the assistant can look up. This list is the whole of its reach: it
 * can't run a query of its own or call anything else in the app, and every
 * lookup runs in a read-only transaction. Results are built field by field:
 * coordinates and the VIN never get into one, and places, driver names and the
 * vehicle's name only when the user includes them (`personal`).
 */
import { setImmediate } from 'node:timers/promises';
import { and, asc, desc, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AskActivitiesDto, UnitPreferences } from '../../api-types.js';
import type { Db } from '../../db/client.js';
import { chargingSessions, drives, savedLocations, vehicles, wallboxes } from '../../db/schema.js';
import { RVM_PARKED_ENERGY } from '../../rivian/parallax/index.js';
import { placeContext, socEnergyKwh } from '../../routes/charging.js';
import { drivePlace } from '../../routes/history.js';
import { loadLocations } from '../../routes/locations.js';
import { getChargingSettings } from '../../routes/settings.js';
import { unitConversions } from '../../units.js';
import { driverNames } from '../drivers.js';
import { HistoryKeys } from '../history-keys.js';
import { estimateCost, sessionPlace, sessionRate, wallboxSpots } from '../locations.js';
import { ParallaxArchive } from '../parallax-archive.js';
import { parkedDays } from '../parked-energy-days.js';
import {
  bucketSeries,
  changesBetween,
  latestChanges,
  latestNumber,
  numericSeries,
} from '../state-history.js';
import {
  AskToolError,
  CHARGE_SORTS,
  DRIVE_SORTS,
  type ChargeFacts,
  type DateRange,
  type DriveFacts,
  type DriveFilter,
  type PlaceFacts,
  type TirePosition,
  batteryHealth,
  chargingStats,
  driveStats,
  filterCharges,
  filterDrives,
  listCharges,
  listDrives,
  localCalendar,
  modeShares,
  rangeBounds,
  round,
  tirePressure,
} from './summaries.js';

const DAY_MS = 86_400_000;
const QUERY_TIMEOUT = '15s';
const MAX_PARKED_DAYS = 92;
const MAX_TIRE_DAYS = 366;
const HOUR_MS = 3_600_000;
/** Days listed one by one; longer ranges get totals only. */
const MAX_LISTED_DAYS = 31;

export interface ToolContext {
  db: Db;
  vehicleId: string;
  units: UnitPreferences;
  timeZone: string;
  now: Date;
  /** Whether results may name places, drivers and the vehicle. */
  personal: boolean;
}

/** A lookup's result, with the records it lists for the page alone. */
class Listing {
  constructor(
    readonly result: object,
    readonly activities: AskActivitiesDto,
  ) {}
}

interface AskTool {
  /** What the page calls it when showing what an answer used. */
  label: string;
  description: string;
  parameters: z.ZodType;
  /** What to tell the model; in a Listing, also what only the page is told. */
  run(ctx: ToolContext, args: unknown): Promise<object>;
}

const isDate = (value: string) => {
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
};
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isDate, 'not a real date')
  // Nothing is recorded outside these, and some work grows with the days between.
  .refine((value) => value >= '2000' && value < '2100', 'outside the years with data')
  .describe('YYYY-MM-DD, included');
const range = { from: date, to: date };

function tool<S extends z.ZodType>(definition: {
  label: string;
  description: string;
  parameters: S;
  run(ctx: ToolContext, args: z.output<S>): Promise<object>;
}): AskTool {
  return {
    ...definition,
    run: (ctx, args) => definition.run(ctx, definition.parameters.parse(args)),
  };
}

function checkRange({ from, to }: DateRange) {
  if (from > to) throw new AskToolError('"from" is after "to"');
}

type PlaceColumns = Pick<
  typeof drives.$inferSelect,
  | 'startLat'
  | 'startLon'
  | 'startPlace'
  | 'startAddress'
  | 'endLat'
  | 'endLon'
  | 'endPlace'
  | 'endAddress'
  | 'driverId'
>;

const PERSONAL_COLUMNS = {
  startLat: drives.startLat,
  startLon: drives.startLon,
  startPlace: drives.startPlace,
  startAddress: drives.startAddress,
  endLat: drives.endLat,
  endLon: drives.endLon,
  endPlace: drives.endPlace,
  endAddress: drives.endAddress,
  driverId: drives.driverId,
};

/** Ways of writing a position, which a dropped pin or a saved place can have for a name. */
const POSITIONS = [
  // 34°00'43"N, or a sign that looks like it
  /\d\s*[°˚]/,
  // Also "1º" in Spanish, so only before a digit or a direction
  /\d\s*º\s*(?:\d|[NSEW]\b)/i,
  // 34.0121, -116.1682 · Lat: 34.0121, Lng: -116.1682 · 34,0121; -116,1682
  /\d{1,3}(?:\.\d{2,}|,\d{4,})\D{1,30}\d{1,3}(?:\.\d{2,}|,\d{4,})/,
  // 40.7128,-74 · 34,012 -116,168
  /\d{1,3}\.\d+\s*[,;/ ]\s*-\d/,
  /\d{1,3},\d{3,}\s*[;/ ]\s*-\d/,
  // N 34 00.726 W 116 10.092 · 34 00 43 N 116 10 05 W
  /\b[NS]\s?\d{1,2}[\s']\s?\d.{0,20}\b[EW]\s?\d{1,3}[\s']\s?\d/i,
  /\d{1,2}[\s']\s?\d{1,2}(?:\.\d+)?.{0,8}(?<![a-z])[NS]\b.{0,20}\d["']*\s?[EW]\b/i,
  // Plus codes and UTM
  /\b[2-9CFGHJMPQRVWX]{4,8}\+[2-9CFGHJMPQRVWX]{2,3}\b/i,
  /\b\d{1,2}\s?[C-X]\s\d{6}\D{1,5}\d{7}\b/i,
];

/** A name, unless it's really a position. */
function withoutCoordinates(name: string | null): string | null {
  // One space at a time: long runs of them are slow to match.
  const text = name?.replace(/%2C/gi, ',').replace(/(?:\s|%20)+/g, ' ');
  return text && POSITIONS.some((position) => position.test(text)) ? null : name;
}

/** Names a drive's places and driver as the Drives page does. */
async function personalNames(ctx: ToolContext) {
  const [places, names] = await Promise.all([
    placeContext(ctx),
    driverNames(ctx.db, ctx.vehicleId),
  ]);
  const placeOf = (
    lat: number | null,
    lon: number | null,
    place: string | null,
    address: string | null,
  ): PlaceFacts | null => {
    const found = drivePlace(lat, lon, place, address, places);
    // An unnamed place is labelled with its coordinates, which go no further.
    const name = found && !found.unnamed ? withoutCoordinates(found.label) : null;
    return name
      ? { name, address: withoutCoordinates(found!.address), isHome: found!.isHome }
      : null;
  };
  return (row: PlaceColumns): NonNullable<DriveFacts['personal']> => ({
    from: placeOf(row.startLat, row.startLon, row.startPlace, row.startAddress),
    to: placeOf(row.endLat, row.endLon, row.endPlace, row.endAddress),
    driver: row.driverId == null ? null : (names.get(row.driverId) ?? null),
  });
}

async function driveRows(
  ctx: ToolContext,
  wanted: DateRange,
  /** Whether places and drivers are needed, if the user includes them. */
  named = false,
): Promise<DriveFacts[]> {
  const bounds = rangeBounds(wanted);
  // As on the Drives page: a drive recorded without a capacity uses the latest.
  const latestCapacity = await latestNumber(ctx.db, ctx.vehicleId, 'batteryCapacity');
  const rows = await ctx.db
    .select({
      id: drives.id,
      startedAt: drives.startedAt,
      endedAt: drives.endedAt,
      distanceKm: drives.distanceKm,
      startBattery: drives.startBattery,
      endBattery: drives.endBattery,
      batteryCapacityKwh: drives.batteryCapacityKwh,
      driveMode: drives.driveMode,
      outsideTempC: drives.avgOutsideTempC,
      elevationGainM: drives.elevationGainM,
      elevationLossM: drives.elevationLossM,
    })
    .from(drives)
    .where(
      and(
        eq(drives.vehicleId, ctx.vehicleId),
        isNotNull(drives.endedAt),
        gte(drives.startedAt, bounds.from),
        lte(drives.startedAt, bounds.to),
      ),
    )
    .orderBy(asc(drives.startedAt));
  const modes = (
    await changesBetween(ctx.db, ctx.vehicleId, ['driveMode'], bounds.from, bounds.to)
  ).flatMap((c) => (typeof c.value === 'string' ? [{ at: c.at, mode: c.value }] : []));
  const facts = rows.map(({ driveMode, ...row }) => ({
    ...row,
    modes: modeShares({ ...row, driveMode }, modes),
    batteryCapacityKwh: row.batteryCapacityKwh ?? latestCapacity,
  }));
  if (!ctx.personal || !named || rows.length === 0) return facts;
  const nameOf = await personalNames(ctx);
  const placed = await ctx.db
    .select({ id: drives.id, ...PERSONAL_COLUMNS })
    .from(drives)
    .where(
      and(
        eq(drives.vehicleId, ctx.vehicleId),
        gte(drives.startedAt, bounds.from),
        lte(drives.startedAt, bounds.to),
      ),
    );
  const namesById = new Map<number, NonNullable<DriveFacts['personal']>>();
  for (const [i, row] of placed.entries()) {
    // Each is held against every named place; let other requests in between.
    if (i % 500 === 499) await setImmediate();
    namesById.set(row.id, nameOf(row));
  }
  return facts.map((fact, i) => ({ ...fact, personal: namesById.get(rows[i]!.id) }));
}

/** What the Charging page calls where a session happened, with its town. */
function chargePlace(
  row: typeof chargingSessions.$inferSelect,
  place: ReturnType<typeof sessionPlace>,
): string {
  if (place.location) return withoutCoordinates(place.location.name) ?? 'unknown';
  if (place.isHome) return 'Home';
  const rivian = row.chargerType === 'rivian_charger' || /^rivian\b/i.test(row.vendor ?? '');
  const network = rivian ? 'Rivian' : row.vendor;
  return [network, row.city].filter(Boolean).join(', ') || 'unknown';
}

/** Charges with the energy and cost the Charging page shows for them. */
async function chargeRows(ctx: ToolContext, wanted: DateRange): Promise<ChargeFacts[]> {
  const bounds = rangeBounds(wanted);
  const [rows, locations, boxes, settings, capacityKwh] = await Promise.all([
    ctx.db
      .select()
      .from(chargingSessions)
      .where(
        and(
          eq(chargingSessions.vehicleId, ctx.vehicleId),
          gte(chargingSessions.startedAt, bounds.from),
          lte(chargingSessions.startedAt, bounds.to),
        ),
      )
      .orderBy(asc(chargingSessions.startedAt)),
    loadLocations(ctx),
    ctx.db.select({ latitude: wallboxes.latitude, longitude: wallboxes.longitude }).from(wallboxes),
    getChargingSettings(ctx),
    latestNumber(ctx.db, ctx.vehicleId, 'batteryCapacity'),
  ]);
  const spots = wallboxSpots(boxes);
  return rows.map((row) => {
    // Positions are used here to find the place, and go no further.
    const place = sessionPlace(row, locations, spots);
    const energyKwh = row.energyKwh ?? socEnergyKwh(row, capacityKwh);
    const estimated =
      row.cost == null ? estimateCost(energyKwh, sessionRate(place, locations)) : null;
    const hasCost = row.cost != null || estimated != null;
    return {
      id: row.id,
      startedAt: row.startedAt,
      energyKwh,
      energyEstimated: row.energyKwh == null && energyKwh != null,
      cost: row.cost == null ? null : Number(row.cost),
      estimatedCost: estimated == null ? null : Number(estimated),
      currency: hasCost ? (row.currency ?? settings.currency) : null,
      isHome: place.isHome,
      ...(ctx.personal ? { place: chargePlace(row, place) } : {}),
    };
  });
}

/** Local days between two YYYY-MM-DD dates, both counted. */
const daysIn = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;

async function parkedEnergy(ctx: ToolContext, wanted: DateRange) {
  const today = localCalendar(ctx.timeZone).day(ctx.now);
  if (daysIn(wanted.from, wanted.to) > MAX_PARKED_DAYS) {
    throw new AskToolError(`Ask for at most ${MAX_PARKED_DAYS} days at a time`);
  }
  const bounds = rangeBounds(wanted);
  const archive = new ParallaxArchive(ctx.db, new HistoryKeys(ctx.db));
  const messages = await archive.messages(ctx.vehicleId, RVM_PARKED_ENERGY, bounds.from, bounds.to);
  // From the first reading there is, however far back was asked for.
  const first = Math.min(...messages.map((m) => m.at.getTime()));
  const back = messages.length
    ? daysIn(localCalendar(ctx.timeZone).day(new Date(first)), today) + 1
    : 0;
  const days = parkedDays(messages, back, ctx.timeZone, ctx.now).filter(
    (d) => d.day >= wanted.from && d.day <= wanted.to,
  );
  const total = (pick: (day: (typeof days)[number]) => number) =>
    round(
      days.reduce((all, day) => all + pick(day), 0),
      2,
    );
  return {
    ...wanted,
    units: { energy: 'kWh' },
    note: "Energy used while parked, as Rivian reports it for the 24 hours up to each day's last reading. Today isn't included, and days without a reading are left out.",
    days_with_readings: days.length,
    total: days.length ? total((d) => d.kwh) : null,
    average_per_day: days.length ? round(total((d) => d.kwh)! / days.length, 2) : null,
    by_use: days.length
      ? {
          climate: total((d) => d.uses.climate),
          system: total((d) => d.uses.system),
          gear_guard: total((d) => d.uses.gearGuard),
          outlets: total((d) => d.uses.outlets),
        }
      : null,
    ...(days.length <= MAX_LISTED_DAYS
      ? { days: days.map((d) => ({ date: d.day, energy_used: round(d.kwh, 2) })) }
      : {}),
  };
}

const TIRES = {
  front_left: 'tirePressureFrontLeft',
  front_right: 'tirePressureFrontRight',
  rear_left: 'tirePressureRearLeft',
  rear_right: 'tirePressureRearRight',
} as const satisfies Record<TirePosition, string>;

async function tireHistory(ctx: ToolContext, wanted: DateRange) {
  if (daysIn(wanted.from, wanted.to) > MAX_TIRE_DAYS) {
    throw new AskToolError(`Ask for at most ${MAX_TIRE_DAYS} days at a time`);
  }
  const bounds = rangeBounds(wanted);
  // A pressure holds until the next one, but not into the future.
  const to = new Date(Math.min(bounds.to.getTime(), ctx.now.getTime()));
  const hourly = async (field: string) => {
    const { opening, changes } = await numericSeries(ctx.db, ctx.vehicleId, field, bounds.from, to);
    return bucketSeries(opening, changes, bounds.from.getTime(), to.getTime(), HOUR_MS);
  };
  return {
    front_left: await hourly(TIRES.front_left),
    front_right: await hourly(TIRES.front_right),
    rear_left: await hourly(TIRES.rear_left),
    rear_right: await hourly(TIRES.rear_right),
  };
}

/** The vehicle's name, and where its last drive ended. */
async function whereabouts(ctx: ToolContext) {
  const [vehicle] = await ctx.db
    .select({ name: vehicles.name })
    .from(vehicles)
    .where(eq(vehicles.id, ctx.vehicleId));
  const [last] = await ctx.db
    .select(PERSONAL_COLUMNS)
    .from(drives)
    .where(and(eq(drives.vehicleId, ctx.vehicleId), isNotNull(drives.endedAt)))
    .orderBy(desc(drives.startedAt))
    .limit(1);
  const to = last ? (await personalNames(ctx))(last).to : null;
  return {
    vehicle_name: vehicle?.name ?? null,
    last_drive_ended_at: to?.name ?? null,
    last_drive_ended_at_address: to?.address ?? null,
  };
}

async function vehicleStatus(ctx: ToolContext) {
  const u = unitConversions(ctx.units);
  const [changes, heard] = await Promise.all([
    latestChanges(
      ctx.db,
      ctx.vehicleId,
      [
        'batteryLevel',
        'batteryLimit',
        'distanceToEmpty',
        'vehicleMileage',
        'otaCurrentVersion',
        ...Object.values(TIRES),
      ],
      null,
    ),
    ctx.db.execute<{ at: string | Date | null }>(sql`
      SELECT MAX(at) AS at FROM state_heartbeats
      WHERE vehicle_seq = (SELECT seq FROM vehicles WHERE id = ${ctx.vehicleId})
    `),
  ]);
  const latest = new Map(changes.map((c) => [c.field, c]));
  const number = (field: string) => {
    const value = latest.get(field)?.value;
    return typeof value === 'number' ? value : null;
  };
  const mileage = number('vehicleMileage');
  const pressureDigits = u.miles ? 1 : 2;
  // A steady value isn't recorded again, so the reading's age is when the
  // vehicle was last heard from, not when the value last changed.
  const heartbeat = heard[0]?.at ? new Date(heard[0].at).getTime() : null;
  const changed = changes.length ? Math.max(...changes.map((c) => c.at)) : null;
  const lastHeard = heartbeat ?? changed;
  return {
    ...(ctx.personal ? await whereabouts(ctx) : {}),
    units: { distance: u.distanceUnit, pressure: u.pressureUnit, battery: '%' },
    note: 'The latest values the vehicle reported. It reports nothing while asleep.',
    last_heard_hours_ago:
      lastHeard == null ? null : round((ctx.now.getTime() - lastHeard) / 3_600_000, 1),
    battery_level: round(number('batteryLevel'), 1),
    charge_limit: round(number('batteryLimit'), 0),
    estimated_range: round(u.distance(number('distanceToEmpty')), 0),
    odometer: round(u.distance(mileage == null ? null : mileage / 1000), 0),
    software_version: latest.get('otaCurrentVersion')?.value ?? null,
    tire_pressure: Object.fromEntries(
      Object.entries(TIRES).map(([position, field]) => [
        position,
        round(u.pressure(number(field)), pressureDigits),
      ]),
    ),
  };
}

const text = z.string().trim().min(1).max(200).optional();
const driveFilter = {
  from_place: text.describe(
    'Only drives that started here; part of a place name or address, or "home"',
  ),
  to_place: text.describe(
    'Only drives that ended here; part of a place name or address, or "home"',
  ),
  driver: text.describe("Only this driver's; part of a name"),
};
const placeFilter = {
  place: text.describe('Only charges here; part of a saved place, network or town, or "home"'),
};
const DRIVE_GROUPS = [
  'none',
  'day',
  'week',
  'month',
  'drive_mode',
  'outside_temperature',
  'net_climb',
] as const;
const CHARGE_GROUPS = ['none', 'day', 'week', 'month', 'home_away'] as const;

/** What narrowed a lookup, to show with its figures: they aren't the whole range's. */
function onlyThose(args: DriveFilter & { place?: string; min_distance?: number }) {
  const parts = [
    args.from_place && `started at "${args.from_place}"`,
    args.to_place && `ended at "${args.to_place}"`,
    args.driver && `driver "${args.driver}"`,
    args.place && `at "${args.place}"`,
    args.min_distance && `at least ${args.min_distance} long`,
  ].filter(Boolean);
  return parts.length ? { only_those: parts.join(', ') } : {};
}

/** How a lookup was grouped, as two of the same data can differ only in that. */
const groupedBy = (group: string) =>
  group === 'none' ? {} : { grouped_by: group.replaceAll('_', ' ') };

/** The lookups, with the places and names in them or without. */
const buildTools = (personal: boolean) =>
  ({
    drive_stats: tool({
      label: 'Drive totals',
      description:
        'Totals for the drives in a date range: count, distance, time, energy used, efficiency, average outside temperature, and height climbed and descended. Can be grouped; by outside_temperature or net_climb shows how cold or hills go with efficiency.' +
        (personal ? ' By end_place shows where the user drives most.' : ''),
      parameters: z.strictObject({
        ...range,
        ...(personal ? driveFilter : {}),
        group_by: z
          .enum(personal ? [...DRIVE_GROUPS, 'start_place', 'end_place', 'driver'] : DRIVE_GROUPS)
          .default('none'),
      }),
      run: async (ctx, args) => {
        checkRange(args);
        const { from, to } = args;
        const rows = filterDrives(await driveRows(ctx, args, true), args as DriveFilter);
        return {
          ...onlyThose(args as DriveFilter),
          ...groupedBy(args.group_by),
          ...driveStats(rows, { from, to }, args.group_by, ctx.units, localCalendar(ctx.timeZone)),
        };
      },
    }),
    list_drives: tool({
      label: 'Drives',
      description:
        'Individual drives in a date range, in the order asked for. Each has its distance, efficiency, outside temperature, and height climbed and descended. Use it for the longest, latest, coldest, hilliest or least efficient drive.' +
        (personal ? ' Also has where each started and ended, when, and who drove.' : ''),
      parameters: z.strictObject({
        ...range,
        ...(personal ? driveFilter : {}),
        sort: z.enum(DRIVE_SORTS).default('newest'),
        min_distance: z
          .number()
          .min(0)
          .default(0)
          .describe("Leaves out shorter drives; in the user's distance unit"),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      run: async (ctx, args) => {
        checkRange(args);
        const { from, to } = args;
        const rows = filterDrives(await driveRows(ctx, args, true), args as DriveFilter);
        const { records, result } = listDrives(
          rows,
          { from, to },
          { sort: args.sort, minDistance: args.min_distance, limit: args.limit },
          ctx.units,
          localCalendar(ctx.timeZone),
        );
        return new Listing(
          {
            ...onlyThose(args as DriveFilter & { min_distance: number }),
            order: args.sort.replaceAll('_', ' '),
            ...result,
          },
          { kind: 'drive', records },
        );
      },
    }),
    charging_stats: tool({
      label: 'Charging totals',
      description:
        'Totals for the charges in a date range: count, energy added and cost. Can be grouped, including by home or away.' +
        (personal ? ' By place shows where the user charges.' : ''),
      parameters: z.strictObject({
        ...range,
        ...(personal ? placeFilter : {}),
        group_by: z.enum(personal ? [...CHARGE_GROUPS, 'place'] : CHARGE_GROUPS).default('none'),
      }),
      run: async (ctx, args) => {
        checkRange(args);
        const { from, to } = args;
        const rows = filterCharges(await chargeRows(ctx, args), (args as { place?: string }).place);
        return {
          ...onlyThose(args as { place?: string }),
          ...groupedBy(args.group_by),
          ...chargingStats(rows, { from, to }, args.group_by, localCalendar(ctx.timeZone)),
        };
      },
    }),
    list_charges: tool({
      label: 'Charges',
      description:
        'Individual charges in a date range, in the order asked for. Each has its energy added, its cost and whether it was at home. Use it for the latest, biggest or most expensive charge.' +
        (personal ? ' Also has where each was, and when.' : ''),
      parameters: z.strictObject({
        ...range,
        ...(personal ? placeFilter : {}),
        sort: z.enum(CHARGE_SORTS).default('newest'),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      run: async (ctx, args) => {
        checkRange(args);
        const { from, to, sort, limit } = args;
        const rows = filterCharges(await chargeRows(ctx, args), (args as { place?: string }).place);
        const { records, result } = listCharges(
          rows,
          { from, to },
          { sort, limit },
          localCalendar(ctx.timeZone),
        );
        return new Listing(
          {
            ...onlyThose(args as { place?: string }),
            order: sort.replaceAll('_', ' '),
            ...result,
          },
          { kind: 'charge', records },
        );
      },
    }),
    vehicle_status: tool({
      label: 'Latest status',
      description:
        'The latest battery level, charge limit, range, odometer, software version and tire pressures.' +
        (personal ? " Also the vehicle's name and where its last drive ended." : ''),
      parameters: z.strictObject({}),
      run: vehicleStatus,
    }),
    battery_health: tool({
      label: 'Battery capacity',
      description: 'How the battery capacity Rivian reports has changed over a date range.',
      parameters: z.strictObject(range),
      run: async (ctx, args) => {
        checkRange(args);
        const bounds = rangeBounds(args);
        const calendar = localCalendar(ctx.timeZone);
        const { opening, changes } = await numericSeries(
          ctx.db,
          ctx.vehicleId,
          'batteryCapacity',
          bounds.from,
          bounds.to,
        );
        const reading = (p: { at: number; value: number }) => ({
          at: new Date(p.at),
          kwh: p.value,
        });
        return batteryHealth(
          opening && reading(opening),
          changes.map(reading),
          args,
          calendar.day(ctx.now),
          calendar,
        );
      },
    }),
    tire_pressure: tool({
      label: 'Tire pressure',
      description: `Each tire's average, lowest and highest pressure in a date range of up to ${MAX_TIRE_DAYS} days, with the outside temperature. Can be grouped to see a trend. For the pressures now, use vehicle_status.`,
      parameters: z.strictObject({
        ...range,
        group_by: z.enum(['none', 'day', 'week', 'month']).default('none'),
      }),
      run: async (ctx, args) => {
        checkRange(args);
        const { from, to } = args;
        return tirePressure(
          await tireHistory(ctx, args),
          await driveRows(ctx, args),
          { from, to },
          args.group_by,
          ctx.units,
          localCalendar(ctx.timeZone),
        );
      },
    }),
    parked_energy: tool({
      label: 'Parked energy',
      description: `Energy used while parked in a date range of up to ${MAX_PARKED_DAYS} days, split into climate, system, Gear Guard and outlets.`,
      parameters: z.strictObject(range),
      run: async (ctx, args) => {
        checkRange(args);
        return parkedEnergy(ctx, args);
      },
    }),
  }) satisfies Record<string, AskTool>;

export const ASK_TOOLS = buildTools(false);
const PERSONAL_TOOLS = buildTools(true);
const toolsFor = (personal: boolean) => (personal ? PERSONAL_TOOLS : ASK_TOOLS);

export type AskToolName = keyof typeof ASK_TOOLS;

const isToolName = (name: string): name is AskToolName => Object.hasOwn(ASK_TOOLS, name);

/** The tools as an OpenAI-compatible request describes them. */
export function toolDefinitions(personal: boolean) {
  return Object.entries(toolsFor(personal)).map(([name, t]) => {
    const { $schema: _schema, ...parameters } = z.toJSONSchema(t.parameters, { io: 'input' });
    return {
      type: 'function' as const,
      function: { name, description: t.description, parameters },
    };
  });
}

/**
 * Runs `work` in a transaction Postgres itself refuses to write in, so even a
 * mistake in a lookup can't change anything.
 */
export function readOnly<T>(db: Db, work: (db: Db) => Promise<T>): Promise<T> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${QUERY_TIMEOUT}'`));
      return work(tx as unknown as Db);
    },
    { accessMode: 'read only' },
  );
}

/** Runs a lookup by name; what went wrong is worded for the model to correct. */
export async function runTool(
  ctx: ToolContext,
  name: string,
  args: unknown,
): Promise<{ result: object; activities?: AskActivitiesDto }> {
  if (!isToolName(name)) throw new AskToolError(`There is no function called "${name}"`);
  const chosen: AskTool = toolsFor(ctx.personal)[name];
  try {
    const found = await readOnly(ctx.db, (db) => chosen.run({ ...ctx, db }, args));
    if (!(found instanceof Listing)) return { result: found };
    return { result: found.result, activities: found.activities };
  } catch (err) {
    if (err instanceof z.ZodError) {
      throw new AskToolError(
        err.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; '),
      );
    }
    throw err;
  }
}

export const toolLabel = (name: string) => (isToolName(name) ? ASK_TOOLS[name].label : name);

/**
 * The first and last day of each kind of data, for the model to ask within.
 * Drives, charges and battery readings don't start on the same day.
 */
export async function dataCoverage(ctx: ToolContext): Promise<string[]> {
  const calendar = localCalendar(ctx.timeZone);
  return readOnly(ctx.db, async (db) => {
    const span = (first: Date | undefined, last: Date | undefined) =>
      first && last ? `${calendar.day(first)} to ${calendar.day(last)}` : 'none recorded';
    const ends = async (table: typeof drives | typeof chargingSessions) => {
      const pick = (order: typeof asc) =>
        db
          .select({ at: table.startedAt })
          .from(table)
          .where(eq(table.vehicleId, ctx.vehicleId))
          .orderBy(order(table.startedAt))
          .limit(1);
      const [[first], [last]] = await Promise.all([pick(asc), pick(desc)]);
      return span(first?.at, last?.at);
    };
    const [state] = await db.execute<{ first: string | Date | null; last: string | Date | null }>(
      sql`SELECT MIN(at) AS first, MAX(at) AS last FROM state_heartbeats
          WHERE vehicle_seq = (SELECT seq FROM vehicles WHERE id = ${ctx.vehicleId})`,
    );
    // The names to ask by, so "work" finds the place saved as such.
    const names = ctx.personal
      ? {
          places: await db
            .select({ name: savedLocations.name, isHome: savedLocations.isHome })
            .from(savedLocations)
            .limit(30),
          drivers: [...(await driverNames(db, ctx.vehicleId)).values()].slice(0, 30),
        }
      : null;
    return [
      `Drives: ${await ends(drives)}`,
      `Charges: ${await ends(chargingSessions)}`,
      `Battery capacity, tire pressure and parked energy: ${span(
        state?.first ? new Date(state.first) : undefined,
        state?.last ? new Date(state.last) : undefined,
      )}`,
      ...(names?.places.length
        ? [
            `Saved places: ${names.places
              .flatMap(({ name, isHome }) => {
                const shown = withoutCoordinates(name);
                if (!shown) return [];
                return isHome && shown.toLowerCase() !== 'home' ? `${shown} (home)` : shown;
              })
              .join(', ')}`,
          ]
        : []),
      ...(names?.drivers.length ? [`Drivers: ${names.drivers.join(', ')}`] : []),
    ];
  });
}
