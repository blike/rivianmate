import type { ChargingSessionDto } from '@server/api-types';

/**
 * A session's energy: the charge under way's reading, else Rivian's, else
 * (until Rivian reports it, often only after unplugging) the estimate from
 * the battery gained.
 */
export function sessionEnergy(
  s: Pick<ChargingSessionDto, 'energyKwh' | 'estimatedEnergyKwh'> | undefined,
  liveKwh: number | null = null,
): { kwh: number; estimated: boolean } | null {
  const kwh = liveKwh ?? s?.energyKwh ?? null;
  if (kwh != null) return { kwh, estimated: false };
  return s?.estimatedEnergyKwh != null ? { kwh: s.estimatedEnergyKwh, estimated: true } : null;
}

/**
 * Cost per kWh stored in the pack. Only completed sessions qualify: a live
 * breakdown can still be changing, and thermal energy is not stored energy.
 */
export function costPerStoredKwh(
  cost: number | null,
  packKwh: number | null,
  completed: boolean,
): number | null {
  if (!completed || cost == null || !Number.isFinite(cost) || cost < 0) return null;
  if (packKwh == null || !Number.isFinite(packKwh) || packKwh <= 0) return null;
  return cost / packKwh;
}

/** Average power over the time spent charging (kW). */
export function averagePowerKw(kwh: number | null, chargingSeconds: number | null): number | null {
  if (kwh == null || chargingSeconds == null || chargingSeconds < 60) return null;
  return kwh / (chargingSeconds / 3600);
}
