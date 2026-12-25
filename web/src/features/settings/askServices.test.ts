import { describe, expect, it } from 'vitest';
import { ASK_SERVICES, serviceOf } from './askServices';

describe('serviceOf', () => {
  it('recognizes each hosted service by its saved address', () => {
    for (const [id, { baseUrl }] of Object.entries(ASK_SERVICES)) {
      if (baseUrl) expect(serviceOf(baseUrl)).toBe(id);
    }
  });

  it('calls anything else a server of your own', () => {
    expect(serviceOf('')).toBe('other');
    expect(serviceOf('http://192.168.1.20:11434/v1')).toBe('other');
  });
});
