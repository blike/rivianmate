/**
 * What the vehicle is doing and whether it's locked up, shared by the web
 * dashboard and the API's vehicle summary so the two always agree.
 */
import { closureStatuses } from './closures.js';
import type { VehicleState } from './rivian/types.js';
import { stateNumber, stateString } from './services/state-utils.js';

export type ActivityKind = 'driving' | 'charging' | 'plugged' | 'parked' | 'asleep';

/**
 * What the vehicle is doing right now. `liveChargerState` is the live charging
 * session's charger state: it follows Parallax, which reports a charge
 * starting before vehicle state does.
 */
export function vehicleActivity(
  state: VehicleState,
  liveChargerState?: string | null,
): { kind: ActivityKind; label: string } {
  const gear = stateString(state, 'gearStatus');
  const power = stateString(state, 'powerState');
  const speed = stateNumber(state, 'gnssSpeed') ?? 0; // m/s
  const charger = stateString(state, 'chargerStatus');
  if (gear === 'drive' || gear === 'reverse' || (power === 'go' && speed > 1)) {
    return { kind: 'driving', label: 'Driving' };
  }
  if (charger === 'chrgr_sts_connected_charging' || liveChargerState === 'charging_active') {
    return { kind: 'charging', label: 'Charging' };
  }
  if (charger === 'chrgr_sts_connected_no_chrg') return { kind: 'plugged', label: 'Plugged in' };
  if (power === 'sleep') return { kind: 'asleep', label: 'Asleep' };
  return { kind: 'parked', label: 'Parked' };
}

/**
 * Locks and openings. `locked` is false if anything lockable is unlocked,
 * null if nothing reports a lock state; `open` labels what's open.
 */
export function securityStatus(
  state: VehicleState | undefined,
  model: string | null | undefined,
): { locked: boolean | null; open: string[] } {
  const { closures, windows } = closureStatuses(state, model);
  const locks = closures.map((c) => c.locked).filter((l): l is boolean => l !== null);
  const locked = locks.length === 0 ? null : locks.every(Boolean);
  const open = [...closures, ...windows].filter((c) => !c.closed).map((c) => c.label);
  return { locked, open };
}
