import { afterEach, describe, expect, it, vi } from 'vitest';
import { RivianClient, orderDates } from './client.js';
import { RivianGovernor } from './governor.js';
import {
  type OrderPayment,
  RivianCooldownError,
  RivianRateLimitError,
  RivianUnauthenticatedError,
} from './types.js';

type Handler = (op: string, headers: Record<string, string>) => Response;

function stubFetch(handler: Handler) {
  const calls: { op: string; headers: Record<string, string> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      const op = (JSON.parse(init.body as string) as { operationName: string }).operationName;
      const headers = init.headers as Record<string, string>;
      calls.push({ op, headers });
      return handler(op, headers);
    }),
  );
  return calls;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

let csrfCounter = 0;
const csrf = () =>
  json({
    data: {
      createCsrfToken: {
        csrfToken: `csrf-${++csrfCounter}`,
        appSessionToken: `asess-${csrfCounter}`,
      },
    },
  });

const tokens = { accessToken: 'access', refreshToken: 'refresh', userSessionToken: 'usess' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RivianClient', () => {
  it('restores session authentication without sending the stored access token as Bearer', async () => {
    const calls = stubFetch((op) =>
      op === 'CreateCSRFToken'
        ? csrf()
        : json({ data: { currentUser: { id: 'u', vehicles: [] } } }),
    );
    const client = new RivianClient({ tokens, governor: new RivianGovernor({ minSpacingMs: 0 }) });
    await client.getUserInfo();
    const headers = calls.find((c) => c.op === 'getUserInfo')!.headers;
    expect(headers['U-Sess']).toBe('usess');
    expect(headers['A-Sess']).toMatch(/^asess-/);
    expect(headers['Csrf-Token']).toMatch(/^csrf-/);
    expect(headers).not.toHaveProperty('Authorization');
  });

  it('rotates the session once on UNAUTHENTICATED and retries', async () => {
    let userInfoCalls = 0;
    const calls = stubFetch((op) => {
      if (op === 'CreateCSRFToken') return csrf();
      userInfoCalls += 1;
      return userInfoCalls === 1
        ? json({ errors: [{ message: 'expired', extensions: { code: 'UNAUTHENTICATED' } }] })
        : json({ data: { currentUser: { id: 'u', vehicles: [] } } });
    });
    const client = new RivianClient({ tokens, governor: new RivianGovernor({ minSpacingMs: 0 }) });
    await expect(client.getUserInfo()).resolves.toEqual({ id: 'u', vehicles: [] });
    expect(calls.filter((c) => c.op === 'CreateCSRFToken')).toHaveLength(2);
  });

  it('gives up after one rotation if still unauthenticated', async () => {
    stubFetch((op) =>
      op === 'CreateCSRFToken'
        ? csrf()
        : json({ errors: [{ message: 'no', extensions: { code: 'UNAUTHENTICATED' } }] }),
    );
    const client = new RivianClient({ tokens, governor: new RivianGovernor({ minSpacingMs: 0 }) });
    await expect(client.getUserInfo()).rejects.toBeInstanceOf(RivianUnauthenticatedError);
  });

  it('treats HTTP 429 as a rate limit and starts a cooldown', async () => {
    stubFetch((op) =>
      op === 'CreateCSRFToken' ? csrf() : json({}, 429, { 'retry-after': '1800' }),
    );
    const governor = new RivianGovernor({ minSpacingMs: 0 });
    const client = new RivianClient({ tokens, governor });
    const err = await client.getUserInfo().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RivianRateLimitError);
    expect((err as RivianRateLimitError).retryAfterMs).toBe(1_800_000);
    expect(governor.cooldownRemainingMs()).toBeGreaterThan(1_700_000);
    expect(governor.snapshot().last24h.rateLimited).toBe(1);
  });

  it('does not contact Rivian or extend the cooldown while paused', async () => {
    const calls = stubFetch((op) => (op === 'CreateCSRFToken' ? csrf() : json({}, 429)));
    const governor = new RivianGovernor({ minSpacingMs: 0 });
    const client = new RivianClient({ tokens, governor });
    await client.getUserInfo().catch(() => {});
    const sent = calls.length;
    const until = governor.snapshot().cooldownUntil;
    await expect(client.getUserInfo()).rejects.toBeInstanceOf(RivianCooldownError);
    expect(calls).toHaveLength(sent);
    expect(governor.snapshot().cooldownUntil).toBe(until);
    expect(governor.snapshot().last24h.rateLimited).toBe(1);
  });

  it('shares one rotation between concurrent callers', async () => {
    const calls = stubFetch(() => csrf());
    const client = new RivianClient({ tokens, governor: new RivianGovernor({ minSpacingMs: 0 }) });
    await Promise.all([client.refreshSession(), client.refreshSession()]);
    expect(calls).toHaveLength(1);
  });

  const newClient = () =>
    new RivianClient({ tokens, governor: new RivianGovernor({ minSpacingMs: 0 }) });

  describe('getOrderSnapshots', () => {
    const orderSnapshotsData = {
      data: {
        user: {
          orderSnapshots: [
            {
              id: 1000000001,
              state: 'ORDERED',
              configurationStatus: 'SOFT_LOCKED',
              fulfillmentSummaryStatus: 'PENDING_FULFILLMENT',
              vehicleId: '01-000000001',
              vin: null,
            },
          ],
        },
      },
    };

    it('asks the orders service, with the session', async () => {
      const calls = stubFetch((op) =>
        op === 'CreateCSRFToken' ? csrf() : json(orderSnapshotsData),
      );
      await expect(newClient().getOrderSnapshots()).resolves.toEqual([
        {
          id: '1000000001',
          state: 'ORDERED',
          configurationStatus: 'SOFT_LOCKED',
          fulfillmentSummaryStatus: 'PENDING_FULFILLMENT',
          vehicleId: '01-000000001',
          vin: null,
        },
      ]);
      const urls = vi.mocked(fetch).mock.calls.map(([url]) => url);
      expect(urls.at(-1)).toBe('https://rivian.com/api/gql/orders/graphql/');
      expect(calls.at(-1)!.headers['U-Sess']).toBe('usess');
      expect(calls.at(-1)!.headers['Csrf-Token']).toMatch(/^csrf-/);
    });

    it('reads a missing user as no orders', async () => {
      stubFetch((op) => (op === 'CreateCSRFToken' ? csrf() : json({ data: { user: null } })));
      await expect(newClient().getOrderSnapshots()).resolves.toEqual([]);
    });

    it('rotates the session once when the CSRF token has expired', async () => {
      let orderCalls = 0;
      const calls = stubFetch((op) => {
        if (op === 'CreateCSRFToken') return csrf();
        orderCalls += 1;
        return orderCalls === 1
          ? json({
              data: null,
              errors: [
                { message: 'Request a new CSRF token', extensions: { code: 'CSRF_TOKEN_EXPIRED' } },
              ],
            })
          : json(orderSnapshotsData);
      });
      await expect(newClient().getOrderSnapshots()).resolves.toHaveLength(1);
      expect(calls.filter((c) => c.op === 'CreateCSRFToken')).toHaveLength(2);
    });

    it("doesn't rotate the shared session on other auth errors", async () => {
      const calls = stubFetch((op) =>
        op === 'CreateCSRFToken'
          ? csrf()
          : json({ errors: [{ message: 'no', extensions: { code: 'UNAUTHENTICATED' } }] }),
      );
      await expect(newClient().getOrderSnapshots()).rejects.toBeInstanceOf(
        RivianUnauthenticatedError,
      );
      expect(calls.filter((c) => c.op === 'CreateCSRFToken')).toHaveLength(1);
      expect(calls.filter((c) => c.op === 'getOrderSnapshots')).toHaveLength(1);
    });
  });

  describe('getOrder', () => {
    it('reads the build record, options and the earliest delivery window', async () => {
      stubFetch((op) =>
        op === 'CreateCSRFToken'
          ? csrf()
          : json({
              data: {
                order: {
                  id: 1000000001,
                  type: 'VEHICLE',
                  state: 'ORDERED',
                  orderDate: '2026-11-20T09:30:00',
                  vin: null,
                  vehicleId: '01-000000001',
                  configurationStatus: 'SOFT_LOCKED',
                  fulfillmentSummaryStatus: 'PENDING_FULFILLMENT',
                  vehicle: {
                    vehicleId: '01-000000001',
                    vin: '7PD2EAAB4VN000001',
                    modelYear: 2027,
                    model: 'R2',
                    make: 'Rivian',
                    plannedBuildDate: '2027-01-15',
                    expectedBuildDate: '2026-12-20',
                    actualGeneralAssemblyDate: '2027-01-12',
                    expectedGeneralAssemblyStartDate: '2027-01-15',
                    status: 'VEHICLE_PREPPED',
                  },
                  payments: [
                    {
                      amount: '58302.90',
                      status: 'PENDING',
                      intent: 'DOWN_PAYMENT',
                      date: '2027-01-28T09:14:00.000Z',
                    },
                    {
                      amount: 100,
                      status: 'SUCCEEDED',
                      intent: 'DEPOSIT',
                      date: '2026-11-20T09:30:00.220Z',
                    },
                    {
                      amount: '400.00',
                      status: 'SUCCEEDED',
                      intent: 'DEPOSIT',
                      date: '2027-01-02T18:00:00.000Z',
                    },
                  ],
                  items: [
                    {
                      title: 'Rivian R2',
                      type: 'VEHICLE',
                      configuration: {
                        options: [{ optionId: 'P1', optionName: 'Launch Green', groupId: 'PAINT' }],
                      },
                    },
                  ],
                  fulfillmentInfo: {
                    fulfillments: [
                      { estimatedDeliveryWindow: null },
                      {
                        estimatedDeliveryWindow: { startDate: '2027-02-10', endDate: '2027-02-20' },
                      },
                      {
                        estimatedDeliveryWindow: { startDate: '2027-02-01', endDate: '2027-02-05' },
                      },
                    ],
                  },
                },
              },
            }),
      );
      const order = await newClient().getOrder('1000000001');
      expect(order).toMatchObject({
        id: '1000000001',
        type: 'VEHICLE',
        vehicle: { vin: '7PD2EAAB4VN000001', modelYear: '2027', status: 'VEHICLE_PREPPED' },
        items: [
          {
            title: 'Rivian R2',
            options: [{ group: 'PAINT', id: 'P1', name: 'Launch Green' }],
          },
        ],
        // Reserved for $100; the $400 completing the deposit placed the order.
        reservedDate: '2026-11-20T09:30:00.220Z',
        orderedDate: '2027-01-02T18:00:00.000Z',
        estimatedDelivery: { start: '2027-02-01', end: '2027-02-05' },
      });
      const urls = vi.mocked(fetch).mock.calls.map(([url]) => url);
      expect(urls.at(-1)).toBe('https://rivian.com/api/gql/orders/graphql/');
    });

    it('reads a missing order as null', async () => {
      stubFetch((op) => (op === 'CreateCSRFToken' ? csrf() : json({ data: { order: null } })));
      await expect(newClient().getOrder('nope')).resolves.toBeNull();
    });
  });

  describe('getDelivery', () => {
    it('reads the appointment from the gateway, with the session headers', async () => {
      const calls = stubFetch((op) =>
        op === 'CreateCSRFToken'
          ? csrf()
          : json({
              data: {
                delivery: {
                  status: 'DELIVERY_ACCEPTED',
                  carrier: 'THIRD_PARTY',
                  vehicleVIN: '7PD2EAAB4VN000001',
                  appointmentDetails: {
                    appointmentId: 'appt-1',
                    startDateTime: '2027-02-06T10:30:00',
                    endDateTime: '2027-02-06T10:45:00',
                    timeZone: 'America/Indiana/Indianapolis',
                  },
                  deliveryAddress: null,
                },
              },
            }),
      );
      await expect(newClient().getDelivery('1000000001')).resolves.toEqual({
        status: 'DELIVERY_ACCEPTED',
        carrier: 'THIRD_PARTY',
        vin: '7PD2EAAB4VN000001',
        appointment: {
          id: 'appt-1',
          start: '2027-02-06T10:30:00',
          end: '2027-02-06T10:45:00',
          timeZone: 'America/Indiana/Indianapolis',
        },
        address: null,
      });
      const urls = vi.mocked(fetch).mock.calls.map(([url]) => url);
      expect(urls.at(-1)).toBe('https://rivian.com/api/gql/gateway/graphql');
      expect(calls.at(-1)!.headers['U-Sess']).toBe('usess');
      expect(calls.at(-1)!.headers).not.toHaveProperty('Authorization');
    });

    it("doesn't rotate the shared session when the resolver refuses it", async () => {
      const calls = stubFetch((op) =>
        op === 'CreateCSRFToken'
          ? csrf()
          : json({ errors: [{ message: 'no', extensions: { code: 'UNAUTHENTICATED' } }] }),
      );
      await expect(newClient().getDelivery('1')).rejects.toBeInstanceOf(RivianUnauthenticatedError);
      expect(calls.filter((c) => c.op === 'CreateCSRFToken')).toHaveLength(1);
    });
  });

  // Rivian retired its charging endpoint (chrg/user/graphql) in December 2026: it
  // answers with a 404 page. The gateway serves the same queries.
  describe('charging queries', () => {
    it('lists registered wallboxes from the gateway', async () => {
      stubFetch((op) =>
        op === 'CreateCSRFToken'
          ? csrf()
          : json({ data: { getRegisteredWallboxes: [{ wallboxId: 'wb-1', name: 'Garage' }] } }),
      );
      await expect(newClient().getRegisteredWallboxes()).resolves.toEqual([
        { wallboxId: 'wb-1', name: 'Garage' },
      ]);
      const urls = vi.mocked(fetch).mock.calls.map(([url]) => url);
      expect(urls.at(-1)).toBe('https://rivian.com/api/gql/gateway/graphql');
    });

    it('reads completed session summaries from the gateway', async () => {
      stubFetch((op) =>
        op === 'CreateCSRFToken' ? csrf() : json({ data: { getCompletedSessionSummaries: null } }),
      );
      await expect(newClient().getChargeHistory()).resolves.toEqual([]);
      const urls = vi.mocked(fetch).mock.calls.map(([url]) => url);
      expect(urls.at(-1)).toBe('https://rivian.com/api/gql/gateway/graphql');
    });
  });

  describe('getOrderImageUrls', () => {
    it('keeps the best render of each view, by order', async () => {
      const image = (orderId: string | null, placement: string, design: string) => ({
        orderId,
        url: `https://render/${orderId}/${placement}/${design}.png`,
        resolution: '@2x',
        size: 'large',
        design,
        placement,
      });
      stubFetch((op) =>
        op === 'CreateCSRFToken'
          ? csrf()
          : json({
              data: {
                getVehicleOrderMobileImages: [
                  image('o1', 'three-quarter', 'light'),
                  image('o1', 'three-quarter', 'dark'),
                  image('o1', 'side', 'dark'),
                  image(null, 'overhead', 'dark'),
                ],
              },
            }),
      );
      await expect(newClient().getOrderImageUrls()).resolves.toEqual({
        o1: { 'three-quarter': 'https://render/o1/three-quarter/dark.png' },
      });
    });
  });
});

describe('orderDates', () => {
  const pay = (date: string, amount: number | null, over: Partial<OrderPayment> = {}) => ({
    amount,
    status: 'SUCCEEDED',
    intent: 'DEPOSIT',
    date,
    ...over,
  });
  // The reservation deposit creates the order record: 220 ms apart.
  const ORDER_DATE = '2025-09-02T15:20:11.000Z';
  const reservation = pay('2025-09-02T15:20:11.220Z', 100);
  const balance = pay('2026-10-28T09:14:00.000Z', 58302.9, { intent: 'DOWN_PAYMENT' });

  it('keeps a reservation’s $100 deposit a reservation, not yet ordered', () => {
    expect(orderDates(ORDER_DATE, [reservation])).toEqual({
      reservedDate: '2025-09-02T15:20:11.220Z',
      orderedDate: null,
    });
  });

  it('dates the order by the deposit completing the vehicle deposit', () => {
    const placed = pay('2026-04-02T10:21:00.000Z', 400);
    expect(orderDates(ORDER_DATE, [balance, placed, reservation])).toEqual({
      reservedDate: '2025-09-02T15:20:11.220Z',
      orderedDate: '2026-04-02T10:21:00.000Z',
    });
  });

  it('counts deposits until they reach the vehicle deposit, however they’re split', () => {
    const second = pay('2026-01-10T12:00:00.000Z', 100);
    const third = pay('2026-04-02T10:21:00.000Z', 300);
    expect(orderDates(ORDER_DATE, [reservation, second, third]).orderedDate).toBe(
      '2026-04-02T10:21:00.000Z',
    );
  });

  it('finds no reservation behind a $500 deposit, the balance placing nothing', () => {
    expect(orderDates(ORDER_DATE, [pay('2025-09-02T15:20:11.220Z', 500), balance])).toEqual({
      reservedDate: null,
      orderedDate: '2025-09-02T15:20:11.220Z',
    });
  });

  it('ignores a deposit that never went through', () => {
    const failed = pay('2026-04-02T10:21:00.000Z', 400, { status: 'CANCELED' });
    expect(orderDates(ORDER_DATE, [reservation, failed]).orderedDate).toBeNull();
  });

  it('falls back to the order date when the payments don’t say', () => {
    const outright = { reservedDate: null, orderedDate: ORDER_DATE };
    expect(orderDates(ORDER_DATE, [])).toEqual(outright);
    expect(orderDates(ORDER_DATE, [pay('2025-09-02T15:20:11.220Z', null)])).toEqual(outright);
  });
});
