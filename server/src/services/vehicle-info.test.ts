import { describe, expect, it } from 'vitest';
import type { Db } from '../db/client.js';
import type { RivianApi } from '../rivian/client.js';
import {
  RivianRateLimitError,
  RivianUnauthenticatedError,
  type UserVehicle,
} from '../rivian/types.js';
import { LiveBus } from './live-bus.js';
import type { TokenStore } from './token-store.js';
import {
  type MonitoredVehicle,
  VehicleMonitor,
  changedVehicleNames,
  displayVehicleName,
  type RivianConnection,
} from './vehicle-monitor.js';

const userVehicle = (
  id: string,
  name: string | null,
  model: string | null = 'R2',
): UserVehicle => ({
  id,
  vin: `VIN-${id}`,
  name,
  roles: null,
  state: null,
  vehicle: {
    id,
    vin: `VIN-${id}`,
    modelYear: 2026,
    make: 'Rivian',
    model,
  },
});

const monitored = (id: string, name: string): MonitoredVehicle => ({
  id,
  vin: `VIN-${id}`,
  name,
  make: 'Rivian',
  model: 'R2',
  modelYear: 2026,
  supportedFeatures: [],
});

describe('vehicle display names from getUserInfo', () => {
  it("uses Rivian's name, then the model and VIN as fallbacks", () => {
    expect(displayVehicleName(userVehicle('v1', 'Blue'))).toBe('Blue');
    expect(displayVehicleName(userVehicle('v1', null, 'R2'))).toBe('R2');
    expect(displayVehicleName(userVehicle('v1', null, null))).toBe('VIN-v1');
  });

  it('finds only the vehicles whose name changed', () => {
    const current = [monitored('v1', 'Old'), monitored('v2', 'Green')];
    const fromRivian = [userVehicle('v1', 'New'), userVehicle('v2', 'Green')];
    expect(changedVehicleNames(current, fromRivian)).toEqual([
      { id: 'v1', name: 'New', storedName: 'New' },
    ]);
  });

  it('reports no changes when names are unchanged', () => {
    const current = [monitored('v1', 'Old'), monitored('v2', 'Green')];
    const fromRivian = [userVehicle('v1', 'Old'), userVehicle('v2', 'Green')];
    expect(changedVehicleNames(current, fromRivian)).toEqual([]);
  });

  it('falls back to the model when a vehicle name is cleared', () => {
    expect(changedVehicleNames([monitored('v1', 'Old')], [userVehicle('v1', null, 'R2')])).toEqual([
      { id: 'v1', name: 'R2', storedName: null },
    ]);
  });

  it('ignores vehicles in getUserInfo that the monitor does not hold', () => {
    expect(
      changedVehicleNames(
        [monitored('v1', 'Old')],
        [userVehicle('v1', 'Old'), userVehicle('v2', 'Other')],
      ),
    ).toEqual([]);
  });
});

/** A monitor primed with a connection and known vehicles, without starting its streams. */
function primedMonitor(
  names: Record<string, string>,
  getCurrentUser: () => Promise<{ vehicles: UserVehicle[] }>,
) {
  const updates: { id: unknown; name: string | null }[] = [];
  const db = {
    update: () => ({
      set: (values: { name: string | null }) => ({
        where: async (condition: { queryChunks: unknown[] }) => {
          const param = condition.queryChunks[3] as { value: unknown };
          updates.push({ id: param.value, name: values.name });
        },
      }),
    }),
  } as unknown as Db;
  let refreshedSessions = 0;
  const api = {
    getUserInfo: getCurrentUser,
    refreshSession: async () => {
      refreshedSessions += 1;
    },
  } as unknown as RivianApi;
  const connection = {
    api,
    stream: { stop: () => {} },
  } as unknown as RivianConnection;
  const monitor = new VehicleMonitor(
    db,
    { setAuthState: async () => {} } as unknown as TokenStore,
    new LiveBus(),
    () => connection,
  );
  // Same shape as the integration tests' monitor fixture, connected and running.
  Object.assign(monitor, { connection, running: true });
  for (const [id, name] of Object.entries(names)) {
    monitor.getVehicles().push(monitored(id, name));
  }
  return {
    monitor,
    updates,
    get refreshedSessions() {
      return refreshedSessions;
    },
  };
}

describe('VehicleMonitor.refreshVehicleInfo', () => {
  it('updates the cache and only the renamed row in the database', async () => {
    let name = 'Old';
    const { monitor, updates } = primedMonitor({ v1: 'Old', v2: 'Green' }, async () => ({
      vehicles: [userVehicle('v1', name), userVehicle('v2', 'Green')],
    }));

    await expect(monitor.refreshVehicleInfo()).resolves.toEqual({ ok: true, updated: 0 });
    expect(updates).toEqual([]);
    expect(monitor.getVehicles().map((v) => v.name)).toEqual(['Old', 'Green']);

    name = 'New';
    await expect(monitor.refreshVehicleInfo()).resolves.toEqual({ ok: true, updated: 1 });
    expect(updates).toEqual([{ id: 'v1', name: 'New' }]);
    expect(monitor.getVehicles().map((v) => v.name)).toEqual(['New', 'Green']);

    // Another refresh with the same name writes nothing.
    await expect(monitor.refreshVehicleInfo()).resolves.toEqual({ ok: true, updated: 0 });
    expect(updates).toHaveLength(1);
  });

  it('writes a cleared name as null and shows the model fallback', async () => {
    const { monitor, updates } = primedMonitor({ v1: 'Old' }, async () => ({
      vehicles: [userVehicle('v1', null, 'R2')],
    }));

    await expect(monitor.refreshVehicleInfo()).resolves.toEqual({ ok: true, updated: 1 });
    expect(updates).toEqual([{ id: 'v1', name: null }]);
    expect(monitor.getVehicles()[0]!.name).toBe('R2');
  });

  it('does nothing once stopped', async () => {
    let calls = 0;
    const { monitor, updates } = primedMonitor({ v1: 'Old' }, async () => {
      calls += 1;
      return { vehicles: [userVehicle('v1', 'New')] };
    });
    await monitor.stop();
    await expect(monitor.refreshVehicleInfo()).resolves.toEqual({
      ok: false,
      error: 'not_connected',
    });
    expect(calls).toBe(0);
    expect(updates).toEqual([]);
  });

  it('does not write when a newer start supersedes an in-flight refresh', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { monitor, updates } = primedMonitor({ v1: 'Old' }, async () => {
      await gate;
      return { vehicles: [userVehicle('v1', 'New')] };
    });

    const inflight = monitor.refreshVehicleInfo(1);
    Object.assign(monitor, { generation: 2 });
    release();
    await expect(inflight).resolves.toEqual({ ok: false, error: 'not_connected' });
    expect(updates).toEqual([]);
    expect(monitor.getVehicles()[0]!.name).toBe('Old');
  });

  it('rotates the session on an auth failure instead of failing silently', async () => {
    const result = primedMonitor({ v1: 'Old' }, async () => {
      throw new RivianUnauthenticatedError('unauthorized');
    });

    await expect(result.monitor.refreshVehicleInfo()).resolves.toEqual({
      ok: false,
      error: 'unauthorized',
    });
    expect(result.refreshedSessions).toBe(1);
  });

  it('reports Rivian rate limits and other failures without changing names', async () => {
    const limited = primedMonitor({ v1: 'Old' }, async () => {
      throw new RivianRateLimitError('slow down');
    });
    await expect(limited.monitor.refreshVehicleInfo()).resolves.toEqual({
      ok: false,
      error: 'rate_limited',
    });
    expect(limited.updates).toEqual([]);
    expect(limited.monitor.getVehicles()[0]!.name).toBe('Old');

    const failed = primedMonitor({ v1: 'Old' }, async () => {
      throw new Error('network down');
    });
    await expect(failed.monitor.refreshVehicleInfo()).resolves.toEqual({
      ok: false,
      error: 'failed',
    });
    expect(failed.updates).toEqual([]);
    expect(failed.monitor.getVehicles()[0]!.name).toBe('Old');
  });
});
