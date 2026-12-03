/**
 * Unit conversions from what Rivian and the server store (kilometres, km/h,
 * metres, °C, bar) to the user's units. Shared by the web app and the API's
 * vehicle summary so both show the same numbers.
 */
import type { UnitPreferences } from './api-types.js';

export const KM_TO_MI = 0.621371;
const M_TO_FT = 3.28084;
const BAR_TO_PSI = 14.5038;

export function unitConversions(units: UnitPreferences) {
  const miles = units.distance === 'mi';
  const fahrenheit = units.temperature === 'F';
  return {
    miles,
    fahrenheit,
    distanceUnit: miles ? ('mi' as const) : ('km' as const),
    elevationUnit: miles ? ('ft' as const) : ('m' as const),
    pressureUnit: miles ? ('psi' as const) : ('bar' as const),
    speedUnit: miles ? ('mph' as const) : ('km/h' as const),
    /** Kilometres (or km/h) to miles (or mph) when distances are in miles. */
    distance: (km: number | null | undefined): number | null =>
      km == null ? null : miles ? km * KM_TO_MI : km,
    temperature: (c: number | null | undefined): number | null =>
      c == null ? null : fahrenheit ? (c * 9) / 5 + 32 : c,
    /** Metres; feet when distances are in miles. */
    elevation: (m: number | null | undefined): number | null =>
      m == null ? null : miles ? m * M_TO_FT : m,
    /** Tire pressure: Rivian reports bar. */
    pressure: (bar: number | null | undefined): number | null =>
      bar == null ? null : miles ? bar * BAR_TO_PSI : bar,
  };
}
