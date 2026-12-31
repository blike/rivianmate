/**
 * REST API response shapes. The web app imports these types (types only —
 * erased at compile time) so both sides stay in sync.
 */
import type { RivianTrafficSnapshot } from './rivian/governor.js';
import type {
  ChargingSchedule,
  Delivery,
  DepartureSchedule,
  LiveSessionData,
  OrderDetail,
  OrderItem,
  OrderVehicle,
  VehicleState,
  VehicleView,
} from './rivian/types.js';
import type { FeedLatestData, FeedTopic, TopicKind } from './rivian/subscription.js';
import type { SavedLocation } from './services/locations.js';
import type { ActivityKind } from './vehicle-activity.js';
import type { MonitorDiagnostics } from './services/vehicle-monitor.js';

export type {
  ChargingSchedule,
  Delivery,
  DepartureSchedule,
  OrderDetail,
  OrderItem,
  OrderVehicle,
  FeedLatestData,
  FeedTopic,
  LiveSessionData,
  TopicKind,
  VehicleState,
  VehicleView,
};

/**
 * What a lookup came back with. A failure stays one: a refused delivery
 * lookup is "unknown", never "no delivery scheduled".
 */
export type LookupDto<T> = { ok: true; value: T } | { ok: false; error: string };

/** A vehicle order, from the order to the delivery: the same story before and after. */
export interface OrderJourneyDto {
  orderId: string;
  /** Whether the vehicle is in the account (so being logged): delivered. */
  delivered: boolean;
  /** Rivian's vehicle id once the order has one; matches VehicleDto.id once delivered. */
  vehicleId: string | null;
  state: string;
  fulfillmentSummaryStatus: string | null;
  detail: LookupDto<OrderDetail | null>;
  /** Null when not asked: the order isn't for a vehicle. */
  delivery: LookupDto<Delivery | null> | null;
  /** Views of the ordered vehicle's render, served at `/api/orders/:orderId/render/:view`. */
  renders: VehicleView[];
}

export interface OrdersDto {
  journeys: OrderJourneyDto[];
  /** When Rivian was last asked; null before the first answer. */
  checkedAt: string | null;
  /** How often orders not yet delivered are asked about again. */
  refreshMinutes: number;
}

export interface SchedulesDto {
  /** null when not fetched yet or Rivian didn't provide it. */
  charging: ChargingSchedule[] | null;
  /**
   * `charging` is only Parallax's next window, as legacy had no schedules
   * (an R2): one day of the week, not the whole schedule.
   */
  chargingFromParallax: boolean;
  departures: DepartureSchedule[] | null;
  departuresUnavailable: boolean;
  chargingUpdatedAt: string | null;
  departuresUpdatedAt: string | null;
}

export interface StatusResponse {
  needsSetup: boolean;
  authed: boolean;
  rivianConnected: boolean;
  rivianAuthState: 'ok' | 'unauthenticated' | null;
  rivianEmail: string | null;
  mockMode: boolean;
  /** A TeslaMate database is set up, so its vehicles can be shown without Rivian. */
  teslamateConfigured: boolean;
  /** First-run setup still has to ask which outside lookups to allow. */
  needsLookupChoice: boolean;
  /** APP_PASSWORD set the password on first boot, so signing in is setup's first step. */
  signInStartsSetup: boolean;
}

export interface ApiKeyDto {
  id: number;
  name: string;
  /** Leading characters of the key (e.g. "rmk_ab12cd34"), so keys can be told apart. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

/** Returned once when a key is created; subsequent listings omit `key`. */
export interface CreatedApiKeyDto extends ApiKeyDto {
  key: string;
}

export interface CreateApiKeyInput {
  name: string;
  /** Optional ISO 8601 expiry timestamp; null or omitted for no expiry. */
  expiresAt?: string | null;
}

export interface VersionResponse {
  /** Package version, e.g. "0.3.0". */
  version: string | null;
  /** Full git commit SHA the image was built from; null outside Docker builds. */
  commit: string | null;
}

export interface VehicleDto {
  id: string;
  vin: string;
  name: string | null;
  make: string | null;
  model: string | null;
  modelYear: number | null;
  /** Views of Rivian's render of this vehicle, served at `/api/vehicles/:id/render/:view`. */
  renders: VehicleView[];
  /** Where its data comes from: Rivian directly, or a TeslaMate database (read-only). */
  source: 'rivian' | 'teslamate';
}

/** What refreshing vehicle names from Rivian changed. */
export interface VehicleRefreshDto {
  /** How many vehicles' names changed; up-to-date names aren't written again. */
  updated: number;
}

export type SummaryUnitsMode = 'user' | 'imperial' | 'metric';

/** The dashboard's activity: driving, charging, plugged, parked or asleep. */
export type VehicleSummaryStatus = ActivityKind;

/**
 * Flat, unit-converted vehicle snapshot for dashboards and integrations
 * (e.g. Homepage customapi, Home Assistant, scripts).
 */
export interface VehicleSummaryDto {
  id: string;
  vin: string;
  name: string | null;
  make: string | null;
  model: string | null;
  modelYear: number | null;
  /** Always Rivian: the API leaves out TeslaMate vehicles. */
  source: 'rivian';
  status: VehicleSummaryStatus;
  statusLabel: string;
  online: boolean | null;
  lastSync: string | null;
  batteryLevel: number | null;
  batteryLimit: number | null;
  /** Reported usable pack capacity (kWh). */
  batteryCapacityKwh: number | null;
  /** Average battery pack cell temperature in `units.temperature` (°F or °C). */
  batteryTemp: number | null;
  /** Estimated remaining range in `units.distance` (mi or km). */
  range: number | null;
  /** Odometer in `units.distance` (mi or km). */
  odometer: number | null;
  /** Current speed in `units.speed` (mph or km/h). */
  speed: number | null;
  /** Current altitude in `units.elevation` (ft or m). */
  altitude: number | null;
  gear: string | null;
  driveMode: string | null;
  powerState: string | null;
  pluggedIn: boolean;
  charging: boolean;
  chargerState: string | null;
  /** Minutes remaining to the charge limit while charging; null otherwise. */
  timeToEndOfChargeMin: number | null;
  /** Live charging power (kW) while actively charging; null otherwise. */
  chargingPowerKw: number | null;
  /** Cabin interior temperature in `units.temperature` (°F or °C). */
  cabinTemp: number | null;
  /** Driver climate setpoint in `units.temperature` (°F or °C). */
  targetTemp: number | null;
  /** Tire pressures in `units.pressure` (psi or bar). */
  tirePressures: {
    frontLeft: number | null;
    frontRight: number | null;
    rearLeft: number | null;
    rearRight: number | null;
  };
  /** True when all lockable closures are locked; false if any is unlocked; null if unreported. */
  locked: boolean | null;
  /** Labels of any open doors, gates, or windows (empty when all closed). */
  openClosures: string[];
  /**
   * Gear Guard, from its video monitoring status: `armed` when locked and
   * watching, `standby` when on but unlocked, `off` when turned off; null if
   * unreported.
   */
  gearGuard: 'armed' | 'standby' | 'off' | null;
  softwareVersion: string | null;
  updateAvailable: string | null;
  location: { lat: number; lon: number; ts: string } | null;
  units: {
    distance: 'mi' | 'km';
    speed: 'mph' | 'km/h';
    temperature: 'F' | 'C';
    pressure: 'psi' | 'bar';
    elevation: 'ft' | 'm';
  };
}

export type { ChargingSettings, SavedLocation } from './services/locations.js';

/** A saved location as created or edited; the server assigns the id. */
export type SavedLocationInput = Omit<SavedLocation, 'id'>;

/** An address search result, for placing a location on the map. */
export interface GeocodeResultDto {
  label: string;
  lat: number;
  lon: number;
}

export interface UnitPreferences {
  distance: 'mi' | 'km';
  temperature: 'F' | 'C';
}

/** Which outside services finished drives are sent to. */
export interface LookupSettings {
  /** Start and end addresses, from OpenStreetMap's Nominatim. */
  addresses: boolean;
  /** The weather along the route, from Open-Meteo. */
  weather: boolean;
}

export interface RivianDiagnosticsResponse {
  monitor: MonitorDiagnostics;
  traffic: RivianTrafficSnapshot;
}

export interface ConnectResponse {
  ok: boolean;
  otpRequired?: boolean;
}

/**
 * A recorded series: the average, and the lowest and highest held over the
 * bucket. For `temp`, an all-null row marks where the vehicle went quiet.
 */
export interface HistoryPoint {
  bucket: string;
  avg: number | null;
  min: number | null;
  max: number | null;
}

/** What the vehicle was doing: the first that applies of updating, driving, charging, asleep, else awake. */
export interface StateSpanDto {
  state: 'driving' | 'charging' | 'updating' | 'awake' | 'asleep';
  from: string;
  to: string;
}

/** Plugged in, split into time spent charging and time just connected. */
export interface ChargeSpanDto {
  kind: 'charging' | 'plugged';
  from: string;
  to: string;
}

/** What the history route charts; `temp` is the pack's cell temperatures. */
export type HistoryMetric = 'battery' | 'range' | 'mileage' | 'temp';

export interface LocationPointDto {
  ts: string;
  lat: number;
  lon: number;
  speedKmh: number | null;
  bearing: number | null;
  altitude: number | null;
  /** The drive it was recorded on, where known; null while parked. */
  driveId?: number | null;
}

/**
 * While a drive is in progress (endedAt null), the end figures (distance,
 * end battery and range, energy) are its readings so far.
 */
export interface DriveDto {
  id: number;
  startedAt: string;
  endedAt: string | null;
  startLat: number | null;
  startLon: number | null;
  endLat: number | null;
  endLon: number | null;
  distanceKm: number | null;
  startBattery: number | null;
  endBattery: number | null;
  /** Battery-% drop × reported pack capacity; null when not computable. */
  energyKwh: number | null;
  elevationGainM: number | null;
  elevationLossM: number | null;
  /** Vehicle's range estimate at the start and end (now, while in progress). */
  startRangeKm: number | null;
  endRangeKm: number | null;
  maxSpeedKmh: number | null;
  /** Time spent moving, leaving out stops; null without route points to tell from. */
  movingSeconds: number | null;
  /** Average outside temperature along the route (°C), from weather model data; null until the drive ends. */
  outsideTempC: number | null;
  /** The weather over the drive, looked up once it ends; null until then or without data. */
  weather: DriveWeatherDto | null;
  driveMode: string | null;
  /** Where navigation was headed, if the vehicle was navigating. */
  destination: { name: string | null; lat: number; lon: number } | null;
  /** Where it started and ended: a saved location's name, or an address once looked up. */
  start: DrivePlaceDto | null;
  end: DrivePlaceDto | null;
  /** Who drove; null when nobody is known (or not looked at yet). */
  driver: DriveDriverDto | null;
}

export interface DriveDriverDto {
  id: number;
  /** The name the user gave, else the one the vehicle reported, else "Driver 2". */
  name: string;
  /** From the vehicle's active profile, or picked by hand. */
  source: 'profile' | 'manual';
}

/** Someone who drives a vehicle, as offered when picking a drive's driver. */
export interface DriverDto {
  id: number;
  /** As DriveDriverDto's name. */
  name: string;
}

/**
 * When RivianMate's drive history starts. Charging history imported from
 * Rivian can reach back further, so totals that set the two against each
 * other start here.
 */
export interface DriveCoverageDto {
  since: string | null;
}

/** When charging history starts: the first session's start, for going to a date. */
export interface ChargingCoverageDto {
  since: string | null;
}

export interface DrivePlaceDto {
  /** A saved location's name ("Work"), "Home", a place navigation named, or a short address, e.g. "306 West Willow Street, Normal". */
  label: string;
  /** Full address, when looked up. */
  address: string | null;
  isHome: boolean;
  /** The saved location, when the place is one. */
  locationId: number | null;
  /** Neither saved nor looked up (address lookups off): the label is the coordinates. */
  unnamed: boolean;
  /** The label is the name navigation gave the place, e.g. "Jumbo Rocks Campground". */
  navigated?: boolean;
}

export interface DriveWeatherDto {
  /** Lowest and highest outside temperature along the route (°C). */
  minC: number;
  maxC: number;
  /**
   * WMO weather code for the drive: the commonest, unless it was wet for a good part of it.
   * 0 clear, 1–3 cloud, 45 fog, 51–67 drizzle/rain, 71–77 snow, 80–99 showers/storms.
   */
  weatherCode: number | null;
  /** Average wind at 10 m (km/h), and where it mostly blew from (degrees). */
  windKmh: number | null;
  windFromDeg: number | null;
}

export interface DriveDetailDto extends DriveDto {
  points: LocationPointDto[];
}

export interface OtaTimelineDto {
  current: string | null;
  available: string | null;
  /**
   * Installed versions, newest first; firstSeen is when RivianMate first saw
   * it. hasNotes is true once its release notes are saved.
   */
  versions: { version: string; firstSeen: string; hasNotes: boolean }[];
  /** The update under way; null with nothing pending. */
  pending: OtaPendingDto | null;
  /** How the most recent tracked update went. */
  lastInstall: OtaInstallDto | null;
}

export interface OtaPendingDto {
  version: string;
  offeredAt: string;
  /** Time spent downloading so far, across any interruptions. */
  downloadMinutes: number | null;
  /** The latest otaStatus and when it began. */
  status: string | null;
  since: string | null;
  /** Download progress (%) when the status began. */
  progressAtStart: number | null;
}

export interface OtaInstallDto {
  version: string;
  installedAt: string;
  /** Time spent downloading, across any interruptions. */
  downloadMinutes: number | null;
  /** From Installing until the install finished. */
  installMinutes: number | null;
  /** The vehicle's install-time estimate. */
  estimatedMinutes: number | null;
}

/** Average tire pressures per time bucket, in bar. */
export interface TirePressurePointDto {
  ts: string;
  frontLeft: number | null;
  frontRight: number | null;
  rearLeft: number | null;
  rearRight: number | null;
}

export interface PhantomDrainDto {
  days: { day: string; lossPct: number; parkedHours: number; pctPerDay: number }[];
  /** Average %/day over all parked time in the window; null if too little data. */
  avgPctPerDay: number | null;
}

/**
 * The battery over a window: its level at each end, and what it lost while
 * parked and unplugged (net of each parked stretch, as phantom drain counts
 * it). Levels in percent; capacity is the latest reported.
 */
export interface BatteryWindowDto {
  capacityKwh: number | null;
  startLevel: number | null;
  endLevel: number | null;
  parkedLossPct: number;
  parkedHours: number;
}

export interface BatteryHealthDto {
  /** Newest valid capacity reading from the vehicle. */
  latest: { kwh: number; at: string } | null;
  /** Last recorded vehicle reading per UTC day, not a daily maximum. */
  reported: { day: string; at: string; kwh: number }[];
  /** Parallax battery_characteristics field 6, or the pack's published usable capacity. */
  ratedCapacity: { kwh: number; at: string } | null;
}

/** The fitted wheel set's rotation reminder, from Parallax vehicle_wheels; distances in km. */
export interface TireRotationDto {
  odometerAtLastRotationKm: number;
  /** 0 when the reminder is off. */
  intervalKm: number;
  /** The vehicle's odometer now; null when it hasn't reported one. */
  odometerKm: number | null;
  /** When the reading arrived. */
  at: string;
}

export interface ChargingCurvePointDto {
  ts: string;
  powerKw: number | null;
  soc: number | null;
  /** The vehicle's forecast for a charge in progress, not a reading. */
  projected?: boolean;
  /**
   * With `projected`: the app's own estimate, from the time left and the
   * charge limit, as Rivian sent no forecast.
   */
  estimated?: boolean;
}

export interface ChargingSessionDto {
  id: number;
  vehicleId: string;
  startedAt: string;
  endedAt: string | null;
  chargerId: string | null;
  chargerType: string | null;
  startSoc: number | null;
  endSoc: number | null;
  /**
   * startedAt → endedAt spans the plug-in. Within it, seconds spent charging
   * (null when unknown), not counting a stretch running since `chargingSince`.
   */
  chargingSeconds: number | null;
  chargingSince: string | null;
  /**
   * First and last moment it was charging within the plug-in, from recorded
   * charger status; null when that wasn't recorded (e.g. imported sessions).
   * A charge still running ends at the latest status reading.
   */
  chargingStartedAt: string | null;
  chargingEndedAt: string | null;
  energyKwh: number | null;
  /** Rivian's split of the energy: stored in the pack vs heating/cooling it. */
  packKwh: number | null;
  thermalKwh: number | null;
  /**
   * Drawn from the charger but not added to the battery, from TeslaMate's
   * AC sessions; it can't tell heating from conversion losses, so it isn't
   * part of `thermalKwh`.
   */
  lossKwh: number | null;
  rangeAddedKm: number | null;
  avgPowerKw: number | null;
  maxPowerKw: number | null;
  cost: string | null;
  currency: string | null;
  lat: number | null;
  lon: number | null;
  /** Charged at home (Rivian's flag, home wallbox, or a home location). */
  isHome: boolean;
  /** The saved location the session was at, if any. */
  location: { id: number; name: string; isHome: boolean } | null;
  /** Energy × the location's rate, when the session has no cost of its own. */
  estimatedCost: string | null;
  /**
   * Until Rivian reports `energyKwh` (often only after unplugging), the
   * energy the battery gained, from its levels and the pack's capacity.
   */
  estimatedEnergyKwh: number | null;
  /** The charge limit when it ended (or now, while it's under way), from recorded state. */
  socLimit: number | null;
  /**
   * live = recorded by RivianMate; rivian = imported from Rivian's history;
   * electrafi, roamer = imported from that app's export; teslamate = read from TeslaMate.
   */
  source: 'live' | 'rivian' | 'live+rivian' | 'electrafi' | 'roamer' | 'teslamate';
  vendor: string | null;
  city: string | null;
  isPublic: boolean | null;
}

export interface WallboxDto {
  wallboxId: string;
  name: string | null;
  model: string | null;
  serialNumber: string | null;
  softwareVersion: string | null;
  maxAmps: number | null;
  maxPower: number | null;
  latitude: number | null;
  longitude: number | null;
  latest: {
    ts: string;
    chargingStatus: string | null;
    power: number | null;
    currentVoltage: number | null;
    currentAmps: number | null;
  } | null;
}

/**
 * Latest readings from Rivian's Parallax feed; each part is null until the
 * vehicle has reported it. `at` is when Rivian sent it.
 */
export interface VehicleInsightsDto {
  /** Last cell temperatures reported (°C); only sent while awake. */
  cellTemps: { avgC: number; maxC: number; minC: number; at: string } | null;
  /** Whether the latest battery report carried temperatures (vehicle awake). */
  cellTempsCurrent: boolean;
  coldWeather: {
    usableSoc: number | null;
    coldSoc: number;
    rangeImpactKm: number;
    at: string;
  } | null;
  /** Energy used while parked, over Rivian's windows (e.g. last 24 h). */
  parkedEnergy: {
    windows: {
      minutes: number;
      kwh: number;
      rangeKm: number;
      /** Null where the source doesn't split it by use (TeslaMate). */
      uses: { climate: number; system: number; gearGuard: number; outlets: number } | null;
    }[];
    at: string;
  } | null;
  /** The vehicle's active navigation; null when it isn't navigating. */
  navigation: {
    destination: { name: string | null; lat: number; lon: number };
    totalDistanceKm: number | null;
    totalDurationS: number | null;
    arrivalSoc: number | null;
    arrivalRangeKm: number | null;
    etaAt: string | null;
    /** The planned route from where it was last calculated, as [lat, lon] points. */
    route: [number, number][] | null;
    remainingKm: number | null;
    remainingS: number | null;
    /** The stops still ahead, the next first and the destination last, with what's left to each. */
    stops: {
      name: string | null;
      lat: number;
      lon: number;
      remainingKm: number | null;
      remainingS: number | null;
      etaAt: string | null;
    }[];
    at: string;
  } | null;
  connectivity: {
    wifi: { ssid: string; rssiDbm: number | null; frequencyMhz: number | null } | null;
    cellular: { carrier: string | null; technology: string | null } | null;
    at: string;
  } | null;
}

/** When the vehicle was plugged in, while it is; null when it isn't (or isn't known). */
export interface PluggedInDto {
  pluggedInAt: string | null;
}

/**
 * One day of parked energy: the last rolling 24-hour window Rivian reported
 * that day, read from the archive. `day` is the date in the zone the request
 * named; `at` is when Rivian sent it, which is where the 24 hours end.
 */
export interface ParkedDayDto {
  /** YYYY-MM-DD in the requested zone. */
  day: string;
  at: string;
  minutes: number;
  kwh: number;
  rangeKm: number;
  uses: { climate: number; system: number; gearGuard: number; outlets: number };
}

/** A timed alert: fires once the condition has lasted `minutes`. */
export interface TimedAlertSettings {
  enabled: boolean;
  minutes: number;
  /** Skip while the vehicle is at home. */
  awayOnly: boolean;
}

export interface NotificationEvents {
  doorOpen: TimedAlertSettings;
  windowOpen: TimedAlertSettings;
  unlocked: TimedAlertSettings;
  tirePressure: { enabled: boolean };
  updateAvailable: { enabled: boolean };
  updateInstalled: { enabled: boolean };
  updateFailed: { enabled: boolean };
  chargingComplete: { enabled: boolean };
  lowBattery: { enabled: boolean; percent: number };
}

export type NotificationChannelKind = 'apprise' | 'discord';

/** A saved destination; the URL itself isn't sent back, since it holds a secret. */
export interface NotificationDestinationDto {
  id: string;
  kind: NotificationChannelKind;
  /** The user's label, e.g. "Family Discord"; null shows the service name. */
  name: string | null;
  /** Enough of the URL to recognize it, e.g. "apprise:8000/notify/…". */
  preview: string;
}

export interface NotificationSettingsDto {
  enabled: boolean;
  destinations: NotificationDestinationDto[];
  /** Where RivianMate is reached, for links in alerts (e.g. release notes). */
  appUrl: string | null;
  events: NotificationEvents;
  /** Whether a home location or wallbox is known, for "not at home" alerts. */
  homeKnown: boolean;
}

/**
 * The full destination list: an `id` without a `url` keeps that saved
 * destination (renamed if `name` changed); a `url` sets a new one. Saved
 * destinations left out are removed.
 */
export interface NotificationDestinationUpdate {
  id?: string;
  kind: NotificationChannelKind;
  name: string | null;
  url?: string;
}

export interface NotificationSettingsUpdate {
  enabled: boolean;
  destinations: NotificationDestinationUpdate[];
  appUrl: string | null;
  events: NotificationEvents;
}

export interface NotificationTestResult {
  id: string;
  kind: NotificationChannelKind;
  name: string | null;
  ok: boolean;
  error: string | null;
}

export type LogLevelName = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

/** One server log line, as shown in Settings → Logs. */
export interface LogEntryDto {
  /** Increases by one per line since startup. */
  seq: number;
  time: string;
  level: LogLevelName;
  component: string | null;
  msg: string;
  /** Everything else logged with the line (status, ms, err...). */
  fields?: Record<string, unknown>;
}

/** First message on the log stream. */
export interface LogBacklogDto {
  /** The server's LOG_LEVEL: lines below it were never recorded. */
  level: string;
  entries: LogEntryDto[];
}

/** The TeslaMate database RivianMate reads from; the URL itself isn't sent back. */
export interface TeslaMateSettingsDto {
  configured: boolean;
  /** The connection without its password, e.g. "postgres://teslamate@nas:5432/teslamate". */
  preview: string | null;
  /** Whether the last read from TeslaMate worked. */
  connected: boolean;
  error: string | null;
  lastReadAt: string | null;
  vehicles: VehicleDto[];
}

export interface TeslaMateSettingsUpdate {
  /** A Postgres connection URL for TeslaMate's database. */
  url: string;
}

/** What an import added, or enriched for existing charging sessions. */
export interface ImportCounts {
  drives: number;
  sessions: number;
  sessionsEnriched: number;
  locationPoints: number;
  stateChanges: number;
  /** Saved places added; absent on imports from before places were. */
  places?: number;
}

/** The kinds of export that can be imported. */
export type ImportFormat = 'electrafi' | 'roamer';

/** An upload waiting to be imported. */
export interface ImportDraftDto {
  id: string;
  format: ImportFormat;
  files: string[];
  /** The vehicles the export has data for, matched by VIN; null when it doesn't say. */
  vehicleIds: string[] | null;
}

export interface ImportSelection {
  vehicleId: string;
  /** IANA time zone the dates are in, and an ElectraFi export's local times. */
  timeZone: string;
  /** Both included, as YYYY-MM-DD in `timeZone`. */
  from: string;
  to: string;
}

/**
 * What an import would do with a drive or charge starting in the chosen dates.
 * new = adds it; recorded = already stored, so it's left alone; newer = past
 * what live recording last reported, so it's left for live data.
 */
export type ImportItemStatus = 'new' | 'recorded' | 'newer';

export interface ImportDrivePreview {
  startedAt: string;
  endedAt: string;
  status: ImportItemStatus;
  distanceKm: number | null;
  startBattery: number | null;
  endBattery: number | null;
  /** Saved locations it starts and ends at. */
  startPlace: string | null;
  endPlace: string | null;
  /** Who the export says drove. */
  driver: string | null;
}

/** What a charge can add to a session that's missing it. */
export type ImportSessionAddition =
  | 'chargingTime'
  | 'batteryLevels'
  | 'energy'
  | 'breakdown'
  | 'range'
  | 'power'
  | 'location'
  | 'curve';

export interface ImportChargePreview {
  startedAt: string;
  endedAt: string;
  /** enrich = adds `adds` to the existing session it overlaps. */
  status: ImportItemStatus | 'enrich';
  adds: ImportSessionAddition[];
  chargingSeconds: number;
  startSoc: number | null;
  endSoc: number | null;
  energyKwh: number | null;
  maxPowerKw: number | null;
  place: string | null;
}

/** What an import of the current selection would do. */
export interface ImportPreviewDto {
  /** The uploaded files' dates, in the chosen time zone. */
  firstDate: string | null;
  lastDate: string | null;
  rows: number;
  /** Rows without a readable date. */
  unreadableRows: number;
  drivesNew: number;
  drivesRecorded: number;
  /** Past what live recording last reported. */
  drivesNewer: number;
  sessionsNew: number;
  sessionsEnriched: number;
  readingsNew: number;
  readingsRecorded: number;
  /** Past what live recording last reported, so left for it. */
  readingsNewer: number;
  /** Names of the saved places it adds, and how many are saved already. */
  placesNew: string[];
  placesRecorded: number;
  warnings: ('odometer' | 'future')[];
  /** Everything starting in the chosen dates, in time order. */
  drives: ImportDrivePreview[];
  charges: ImportChargePreview[];
}

export interface ImportBatchDto {
  id: number;
  vehicleId: string;
  format: ImportFormat;
  files: string[];
  timeZone: string;
  from: string;
  to: string;
  status: 'running' | 'done' | 'failed';
  counts: ImportCounts | null;
  /** Share of the rows handled so far (0–1), while running. */
  progress: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ImportsDto {
  draft: ImportDraftDto | null;
  batches: ImportBatchDto[];
}

/** The kinds of record a trip can hold. */
export type TripActivityKind = 'drive' | 'charge';

/** A trip's own fields. */
export interface TripDto {
  id: number;
  vehicleId: string;
  name: string;
  notes: string | null;
  /**
   * The trip's days, as YYYY-MM-DD: finished drives and charges that start
   * within them join on their own, and ones taken out stay out. Null without
   * dates, holding only what's put in it.
   */
  startDate: string | null;
  endDate: string | null;
  /** The zone the dates are days in; set with a start date. */
  timeZone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TripCostDto {
  currency: string | null;
  amount: number;
  /** Some of it is a rate-based estimate. */
  estimated: boolean;
}

/**
 * A trip's totals, from the figures its drives and charges have. Each `with…`
 * count says how many a total covers, so a gap in the data can be shown.
 */
export interface TripStatsDto {
  drives: number;
  charges: number;
  /** First activity's start and last one's end; null with no activities. */
  startedAt: string | null;
  endedAt: string | null;
  /**
   * When the last activity began. The trip's days run to this, so a charge
   * that started on its last evening and ran overnight doesn't add a day.
   */
  lastStartedAt: string | null;
  distanceKm: number;
  drivesWithDistance: number;
  /** Start to end of each drive. */
  drivingSeconds: number;
  /** Time the vehicle charged, not time plugged in. */
  chargingSeconds: number;
  chargesWithTime: number;
  /** Battery energy used on drives, estimated from the battery level. */
  energyUsedKwh: number;
  /** Energy charged; includes estimates from battery gained when `energyAddedEstimated`. */
  energyAddedKwh: number;
  energyAddedEstimated: boolean;
  chargesWithEnergy: number;
  /** The drives with both figures, which efficiency is worked out from. */
  efficiency: { distanceKm: number; energyKwh: number; drives: number } | null;
  /** One total per currency, as different currencies can't be added. */
  costs: TripCostDto[];
  chargesWithCost: number;
}

export interface TripSummaryDto extends TripDto {
  stats: TripStatsDto;
}

export interface TripDetailDto extends TripSummaryDto {
  drives: DriveDto[];
  sessions: ChargingSessionDto[];
  /** Activities in the trip that can't be read, e.g. with TeslaMate unreachable. */
  missing: number;
}

/** A point along a trip's elevation profile. */
export interface TripProfilePointDto {
  /** Distance along this drive's route. */
  km: number;
  altitudeM: number;
}

/** A drive's line on a trip's map, as [lat, lon] pairs, and the ground it covered. */
export interface TripRouteDto {
  driveId: number;
  points: [number, number][];
  /** Empty without altitude readings. */
  profile: TripProfilePointDto[];
}

/** Which trip an activity is in. */
export interface TripAssignmentDto {
  kind: TripActivityKind;
  activityId: number;
  tripId: number;
  tripName: string;
}

/** Finished activities in a date window, for choosing what goes in a trip. */
export interface TripCandidatesDto {
  drives: DriveDto[];
  sessions: ChargingSessionDto[];
  assignments: TripAssignmentDto[];
  /** Taken out of the trip asked about (`tripId`); empty without one. */
  excluded: TripActivityRef[];
}

export interface TripInput {
  name: string;
  notes?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  timeZone?: string | null;
}

export interface TripActivityRef {
  kind: TripActivityKind;
  id: number;
}

/** The assistant that answers questions about the vehicle's data. */
export interface AskSettingsDto {
  enabled: boolean;
  /** Base address of an OpenAI-compatible API. */
  baseUrl: string;
  model: string;
  /** Whether an API key is saved; the key itself is never sent back. */
  hasKey: boolean;
  /** Whether lookups include places, driver names and the vehicle's name. */
  includePersonal: boolean;
}

/** A switch to change on its own, for the server the page showed. */
export interface AskSwitchUpdate {
  enabled?: boolean;
  includePersonal?: boolean;
  baseUrl: string;
}

export interface AskSettingsUpdate {
  /** Left out stays as it is. */
  enabled?: boolean;
  baseUrl: string;
  model: string;
  /** Left out keeps the saved key; null removes it. */
  apiKey?: string | null;
  /** Left out keeps the choice for this server, else goes by where it is. */
  includePersonal?: boolean;
  /** What the page showed as saved; refused if that has changed since. */
  shown?: Pick<AskSettingsDto, 'baseUrl' | 'includePersonal'>;
}

export interface AskTestResult {
  ok: boolean;
  error: string | null;
}

/** The models a server offers, or why they couldn't be listed. */
export interface AskModelsResult {
  models: string[];
  error: string | null;
}

export interface AskMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Something looked up for an answer: exactly what the model was given. */
export interface AskSourceDto {
  label: string;
  result: Record<string, unknown>;
  /** The drives or charges it lists, for the page to show and link to. The model isn't told these. */
  activities?: AskActivitiesDto;
}

/** Which records a lookup listed, in the order of its rows. */
export interface AskActivitiesDto {
  kind: 'drive' | 'charge';
  records: { id: number; startedAt: string }[];
}

/** Something done on the way to an answer, once it's finished. */
export type AskStepDto =
  | { type: 'thinking'; text: string; ms: number }
  | {
      type: 'lookup';
      label: string;
      /** What the model asked for: dates, grouping and so on. */
      args: Record<string, unknown>;
      /** Why it came to nothing, if it did. */
      error: string | null;
      ms: number;
    };

/** Work on an answer as it happens, one JSON object to a line, for a request that accepts that. */
export type AskStreamEvent =
  /** More of what the model is thinking. */
  | { type: 'thinking'; text: string }
  /** A lookup has started. */
  | { type: 'lookup'; label: string; args: Record<string, unknown> }
  /** The step under way has finished; this is all of it. */
  | { type: 'step'; step: AskStepDto }
  /** The model has started on the answer, which comes whole. */
  | { type: 'writing' }
  /** Always last, unless there's an error. */
  | { type: 'done'; answer: AskAnswerDto }
  | { type: 'error'; error: string };

export interface AskAnswerDto {
  answer: string;
  /** What was done to get there, in order. Thinking is only in it if the model's server says. */
  trace: AskStepDto[];
  sources: AskSourceDto[];
}
