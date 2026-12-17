import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RANGE,
  isAllTime,
  loadRange,
  prefetchRanges,
  RANGES,
  rangeOf,
  refreshOf,
  saveRange,
} from './options';

describe('periods', () => {
  it('ends the list with all time, the only period of no fixed length', () => {
    expect(RANGES.at(-1)!.label).toBe('all');
    expect(isAllTime(RANGES.at(-1)!)).toBe(true);
    expect(RANGES.filter(isAllTime)).toHaveLength(1);
  });

  it('leaves all time out of what loads ahead, but still loads its neighbour', () => {
    // 12 months' neighbour is all time, whose window is the whole history.
    expect(prefetchRanges(rangeOf('12m')).map((r) => r.label)).toEqual(['6m']);
    expect(prefetchRanges(rangeOf('7d')).map((r) => r.label)).toEqual(['24h', '14d']);
    // All time still loads the bounded period beside it.
    expect(prefetchRanges(rangeOf('all')).map((r) => r.label)).toEqual(['12m']);
  });

  it('reads all time once instead of polling it', () => {
    expect(refreshOf(rangeOf('all'))).toMatchObject({ refetchInterval: false });
    // Fixed-length periods keep their own polling.
    expect(refreshOf(rangeOf('12m'))).toEqual({});
  });
});

describe('the period last picked', () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubStorage = () => {
    const held = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
    });
    return held;
  };

  it('is the default until one is picked, then that one', () => {
    stubStorage();
    expect(loadRange()).toBe(DEFAULT_RANGE);
    for (const { label } of RANGES) {
      saveRange(label);
      expect(loadRange()).toBe(label);
    }
  });

  it('falls back to the default when the one saved is no longer offered', () => {
    const held = stubStorage();
    saveRange('30d');
    for (const key of held.keys()) held.set(key, '45d');
    expect(loadRange()).toBe(DEFAULT_RANGE);
  });

  it('does without storage the browser refuses', () => {
    const refuse = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    expect(() => saveRange('30d')).not.toThrow();
    expect(loadRange()).toBe(DEFAULT_RANGE);
  });
});
