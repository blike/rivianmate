import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import type { AppContext } from '../context.js';
import { TokenCrypto } from '../crypto.js';
import { silentLogger } from '../logger.js';
import type { VehicleNameRefreshResult } from '../services/vehicle-monitor.js';

describe('refreshing vehicle names from Rivian', () => {
  const crypto = new TokenCrypto('a'.repeat(32));
  let app: FastifyInstance;
  let result: VehicleNameRefreshResult;
  const refreshVehicleInfo = vi.fn(async () => result);

  const post = (session = true) =>
    app.inject({
      method: 'POST',
      url: '/api/vehicles/refresh',
      cookies: session ? { rivianmate_session: crypto.createSession(60_000) } : {},
    });

  beforeAll(async () => {
    const ctx = {
      config: { MOCK_RIVIAN: false },
      log: silentLogger,
      crypto,
      monitor: { refreshVehicleInfo },
    } as unknown as AppContext;
    app = await buildApp(ctx);
  });
  afterAll(() => app.close());
  beforeEach(() => refreshVehicleInfo.mockClear());

  it('needs a browser session', async () => {
    const res = await post(false);
    expect(res.statusCode).toBe(401);
    expect(refreshVehicleInfo).not.toHaveBeenCalled();
  });

  it('returns how many names changed', async () => {
    result = { ok: true, updated: 2 };
    const res = await post();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ updated: 2 });
    expect(refreshVehicleInfo).toHaveBeenCalledOnce();
  });

  it('says when Rivian is not connected', async () => {
    result = { ok: false, error: 'not_connected' };
    const res = await post();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'Rivian is not connected' });
  });

  it('passes on rejected credentials', async () => {
    result = { ok: false, error: 'unauthorized' };
    const res = await post();
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'Rivian rejected the credentials' });
  });

  it('passes on rate limits and other failures', async () => {
    result = { ok: false, error: 'rate_limited' };
    const limited = await post();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toEqual({ error: 'Rivian is rate limiting; try again later' });

    result = { ok: false, error: 'failed' };
    const failed = await post();
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toEqual({ error: 'Couldn’t refresh vehicle names; try again' });
  });
});
