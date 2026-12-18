import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadVehicleId, saveVehicleId, shownVehicleId } from './vehicleChoice';

describe('the vehicle last picked', () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubStorage = () => {
    const held = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
    });
    return held;
  };

  it('is none until one is picked, then that one', () => {
    stubStorage();
    expect(loadVehicleId()).toBeUndefined();
    saveVehicleId('v2');
    expect(loadVehicleId()).toBe('v2');
    saveVehicleId('v1');
    expect(loadVehicleId()).toBe('v1');
  });

  it('does without storage the browser refuses', () => {
    const refuse = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    expect(() => saveVehicleId('v2')).not.toThrow();
    expect(loadVehicleId()).toBeUndefined();
  });
});

describe('the vehicle shown', () => {
  const vehicles = [{ id: 'v1' }, { id: 'v2' }];

  it('is the one picked while the account lists it', () => {
    expect(shownVehicleId(vehicles, 'v2')).toBe('v2');
  });

  it('is the first when none was picked', () => {
    expect(shownVehicleId(vehicles, undefined)).toBe('v1');
  });

  it('is the first when the one picked is no longer listed', () => {
    expect(shownVehicleId(vehicles, 'sold')).toBe('v1');
  });

  it('is none until there are vehicles', () => {
    expect(shownVehicleId(undefined, 'v2')).toBeUndefined();
    expect(shownVehicleId([], 'v2')).toBeUndefined();
  });
});
