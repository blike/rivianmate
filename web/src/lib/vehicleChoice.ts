const VEHICLE_KEY = 'rivianmate.selectedVehicle';

/** The vehicle last picked in this browser, if one was and storage allows. */
export function loadVehicleId(): string | undefined {
  try {
    return localStorage.getItem(VEHICLE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveVehicleId(id: string): void {
  try {
    localStorage.setItem(VEHICLE_KEY, id);
  } catch {
    // Only a convenience: the app would open on the first vehicle again.
  }
}

/**
 * The vehicle to show: the one picked while the account still lists it, else the
 * first. A saved pick can outlive its vehicle (sold, or its source disconnected),
 * so it is checked rather than trusted. It is kept, not cleared, in case the
 * vehicle comes back.
 */
export function shownVehicleId(
  vehicles: readonly { id: string }[] | undefined,
  picked: string | undefined,
): string | undefined {
  return vehicles?.some((v) => v.id === picked) ? picked : vehicles?.[0]?.id;
}
