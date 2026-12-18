import type {
  LiveSessionData,
  SummaryUnitsMode,
  UnitPreferences,
  VehicleSummaryDto,
} from '../api-types.js';
import type { VehicleState } from '../rivian/types.js';
import { unitConversions } from '../units.js';
import { securityStatus, vehicleActivity } from '../vehicle-activity.js';
import { NAV_COVERS_MS, stateLocation, stateNumber, stateString } from './state-utils.js';

/** gearGuardVideoStatus: Engaged once locked, Enabled while unlocked, Disabled when off. */
const GEAR_GUARD: Record<string, VehicleSummaryDto['gearGuard']> = {
  engaged: 'armed',
  enabled: 'standby',
  disabled: 'off',
};

export interface SummaryVehicleMeta {
  id: string;
  vin: string;
  name: string | null;
  make: string | null;
  model: string | null;
  modelYear: number | null;
  source: 'rivian';
}

export function resolveSummaryUnits(
  mode: SummaryUnitsMode,
  userUnits: UnitPreferences,
): UnitPreferences {
  if (mode === 'imperial') return { distance: 'mi', temperature: 'F' };
  if (mode === 'metric') return { distance: 'km', temperature: 'C' };
  return userUnits;
}

function round(value: number | null, digits: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function currentSpeedMps(state: VehicleState): number | null {
  const gnss = stateNumber(state, 'gnssSpeed');
  if (gnss != null) return gnss;
  // Avoid surfacing a stale navigation speed from an earlier drive while parked.
  if (stateString(state, 'gearStatus') === 'park') return null;
  const nav = state.navLocation;
  if (nav?.speedMps == null) return null;
  const navAt = Date.parse(nav.timeStamp);
  const gnssAt = state.gnssLocation ? Date.parse(state.gnssLocation.timeStamp) : Number.NaN;
  if (Number.isFinite(navAt) && Number.isFinite(gnssAt) && gnssAt - navAt > NAV_COVERS_MS) {
    return null;
  }
  return nav.speedMps;
}

function liveNumber(record: { value: string | number | null } | null | undefined): number | null {
  if (record?.value == null) return null;
  const n = Number(record.value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Builds a flat, unit-converted summary from raw `VehicleState` and optional
 * live charging data. Keeps conversions consistent with the web dashboard.
 */
export function buildVehicleSummary(
  vehicle: SummaryVehicleMeta,
  state: VehicleState,
  prefs: UnitPreferences,
  liveCharging: LiveSessionData | null = null,
): VehicleSummaryDto {
  // The same conversions the web app shows, rounded for widgets.
  const u = unitConversions(prefs);
  const convertKm = (km: number | null) => round(u.distance(km), 1);
  const convertMetersToDist = (m: number | null) =>
    round(u.distance(m == null ? null : m / 1000), 1);
  const convertSpeedMps = (mps: number | null) =>
    round(u.distance(mps == null ? null : mps * 3.6), 1);
  const convertAltitudeM = (m: number | null) => round(u.elevation(m), 0);
  const convertTempC = (c: number | null) => round(u.temperature(c), 1);
  const convertPressureBar = (bar: number | null) => round(u.pressure(bar), u.miles ? 1 : 2);

  const speedMps = currentSpeedMps(state);
  const chargerStatus = stateString(state, 'chargerStatus');
  const chargerState = stateString(state, 'chargerState');
  const liveChargerState =
    liveCharging?.vehicleChargerState?.value == null
      ? null
      : String(liveCharging.vehicleChargerState.value);

  // The dashboard's own reading of what the vehicle is doing.
  const { kind: status, label: statusLabel } = vehicleActivity(state, liveChargerState);
  const charging = status === 'charging';
  const pluggedIn = charging || (chargerStatus?.startsWith('chrgr_sts_connected') ?? false);

  const liveSecondsLeft = charging ? liveNumber(liveCharging?.timeRemaining) : null;
  const rawTimeLeft =
    liveSecondsLeft != null && liveSecondsLeft > 0
      ? liveSecondsLeft / 60
      : stateNumber(state, 'timeToEndOfCharge');
  const timeToEndOfChargeMin =
    charging && rawTimeLeft != null && rawTimeLeft > 0 ? Math.round(rawTimeLeft) : null;

  const livePowerNum = charging ? liveNumber(liveCharging?.power) : null;
  const chargingPowerKw = livePowerNum != null ? round(livePowerNum, 1) : null;

  const batteryLevel = round(
    (charging ? liveNumber(liveCharging?.soc) : null) ?? stateNumber(state, 'batteryLevel'),
    1,
  );
  const batteryLimit = round(
    (charging ? liveNumber(liveCharging?.socLimit) : null) ?? stateNumber(state, 'batteryLimit'),
    0,
  );
  const batteryCapacityKwh = round(
    (charging ? liveNumber(liveCharging?.batteryCapacityKwh) : null) ??
      stateNumber(state, 'batteryCapacity'),
    1,
  );

  const { locked, open: openClosures } = securityStatus(state, vehicle.model);

  const currentVersion = stateString(state, 'otaCurrentVersion');
  const availableRaw = stateString(state, 'otaAvailableVersion');
  const updateAvailable =
    availableRaw && availableRaw !== '0.0.0' && availableRaw !== currentVersion
      ? availableRaw
      : null;

  const fix = stateLocation(state);

  return {
    id: vehicle.id,
    vin: vehicle.vin,
    name: vehicle.name,
    make: vehicle.make,
    model: vehicle.model,
    modelYear: vehicle.modelYear,
    source: vehicle.source,
    status,
    statusLabel,
    online: state.cloudConnection?.isOnline ?? null,
    lastSync: state.cloudConnection?.lastSync ?? null,
    batteryLevel,
    batteryLimit,
    batteryCapacityKwh,
    batteryTemp: convertTempC(stateNumber(state, 'batteryTempAvg')),
    range: convertKm(stateNumber(state, 'distanceToEmpty')),
    odometer: convertMetersToDist(stateNumber(state, 'vehicleMileage')),
    speed: convertSpeedMps(speedMps),
    altitude: convertAltitudeM(stateNumber(state, 'gnssAltitude')),
    gear: stateString(state, 'gearStatus'),
    driveMode: stateString(state, 'driveMode'),
    powerState: stateString(state, 'powerState'),
    pluggedIn,
    charging,
    chargerState: chargerState ?? liveChargerState,
    timeToEndOfChargeMin,
    chargingPowerKw,
    cabinTemp: convertTempC(stateNumber(state, 'cabinClimateInteriorTemperature')),
    targetTemp: convertTempC(stateNumber(state, 'cabinClimateDriverTemperature')),
    tirePressures: {
      frontLeft: convertPressureBar(stateNumber(state, 'tirePressureFrontLeft')),
      frontRight: convertPressureBar(stateNumber(state, 'tirePressureFrontRight')),
      rearLeft: convertPressureBar(stateNumber(state, 'tirePressureRearLeft')),
      rearRight: convertPressureBar(stateNumber(state, 'tirePressureRearRight')),
    },
    locked,
    openClosures,
    gearGuard: GEAR_GUARD[stateString(state, 'gearGuardVideoStatus')?.toLowerCase() ?? ''] ?? null,
    softwareVersion: currentVersion && currentVersion !== '0.0.0' ? currentVersion : null,
    updateAvailable,
    location: fix ? { lat: fix.latitude, lon: fix.longitude, ts: fix.timeStamp } : null,
    units: {
      distance: u.distanceUnit,
      speed: u.speedUnit,
      temperature: prefs.temperature,
      pressure: u.pressureUnit,
      elevation: u.elevationUnit,
    },
  };
}
