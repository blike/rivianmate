/**
 * The assistant against a real Postgres and a stand-in model server. Skipped
 * unless TEST_DATABASE_URL points at a disposable database (tables are
 * truncated).
 */
import { type IncomingHttpHeaders, type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import type { AskAnswerDto, AskSettingsUpdate, AskStreamEvent } from '../api-types.js';
import type { AppContext } from '../context.js';
import { TokenCrypto } from '../crypto.js';
import { createDb, runMigrations } from '../db/client.js';
import {
  appSettings,
  chargingSessions,
  drivers,
  drives,
  savedLocations,
  stateChanges,
  stateHeartbeats,
  vehicles,
} from '../db/schema.js';
import { silentLogger } from '../logger.js';
import { ASK_TOOLS, readOnly } from '../services/ask/tools.js';
import { HistoryKeys } from '../services/history-keys.js';
import { askRoutes } from './ask.js';

const url = process.env.TEST_DATABASE_URL;
const here = dirname(fileURLToPath(import.meta.url));
const VEHICLE = 'v1';
const RANGE = { from: '2026-11-01', to: '2026-11-30' };

/** Things in the database that must never be sent to a model. */
const SECRETS = [
  'VIN0SECRET',
  'Pet Name',
  'Alex Driver',
  'Secret Cafe',
  '12 Hidden Lane',
  'Smallville',
  'Grandma House',
  'ChargeVendor',
  '42.4242',
  '71.7171',
];

type Reply = { content?: string | null; tool_calls?: unknown[]; reasoning_content?: string };
interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: {
    model: string;
    messages: { role: string; content: string }[];
    tools: unknown[];
    stream?: boolean;
  };
}

const call = (name: string, args: unknown, id = 'c1') => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
});

describe.skipIf(!url)('assistant with Postgres', () => {
  let handle: ReturnType<typeof createDb>;
  let app: FastifyInstance;
  let model: Server;
  let baseUrl: string;
  let received: Received[];
  let replies: (
    | Reply
    | { status: number; body: string; location?: string }
    | { deltas: object[]; cut?: boolean }
  )[];

  beforeAll(async () => {
    await runMigrations(url!, join(here, '..', '..', 'drizzle'));
    handle = createDb(url!);
    model = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({
          path: req.url!,
          headers: req.headers,
          body: (body ? JSON.parse(body) : null) as Received['body'],
        });
        const reply = replies.shift() ?? { content: 'done' };
        if ('status' in reply) {
          res.writeHead(reply.status, reply.location ? { Location: reply.location } : {});
          res.end(reply.body);
          return;
        }
        if ('deltas' in reply) {
          res.setHeader('Content-Type', 'text/event-stream');
          for (const delta of reply.deltas) {
            res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
          }
          res.end(reply.cut ? '' : 'data: [DONE]\n\n');
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', ...reply } }] }));
      });
    });
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;

    app = Fastify();
    app.setErrorHandler((err, _request, reply) =>
      reply.code(err instanceof ZodError ? 400 : 500).send({ error: String(err) }),
    );
    await askRoutes(app, {
      db: handle.db,
      log: silentLogger,
      crypto: new TokenCrypto('a'.repeat(32)),
    } as unknown as AppContext);
  });
  afterAll(async () => {
    await app?.close();
    await new Promise((resolve) => model.close(resolve));
    await handle.sql.end();
  });

  beforeEach(async () => {
    received = [];
    replies = [];
    await handle.sql`TRUNCATE app_settings, saved_locations, vehicles RESTART IDENTITY CASCADE`;
    const [vehicle] = await handle.db
      .insert(vehicles)
      .values({ id: VEHICLE, vin: 'VIN0SECRET', name: 'Pet Name' })
      .returning();
    const [driver] = await handle.db
      .insert(drivers)
      .values({ vehicleId: VEHICLE, name: 'Alex Driver' })
      .returning();
    await handle.db.insert(savedLocations).values({
      name: 'Grandma House',
      lat: 42.4242,
      lon: -71.7171,
      radiusM: 150,
      isHome: true,
      ratePerKwh: 0.5,
    });
    await handle.db.insert(drives).values({
      vehicleId: VEHICLE,
      startedAt: new Date('2026-11-05T15:00:00Z'),
      endedAt: new Date('2026-11-05T15:30:00Z'),
      distanceKm: 16.09344,
      startBattery: 80,
      endBattery: 76,
      batteryCapacityKwh: 100,
      driveMode: 'everyday',
      startLat: 42.4242,
      startLon: -71.7171,
      startPlace: 'Secret Cafe',
      startAddress: '12 Hidden Lane',
      destinationName: 'Secret Cafe',
      driverId: driver!.id,
    });
    await handle.db.insert(chargingSessions).values({
      vehicleId: VEHICLE,
      startedAt: new Date('2026-11-06T15:00:00Z'),
      endedAt: new Date('2026-11-06T18:00:00Z'),
      energyKwh: 20,
      lat: 42.4242,
      lon: -71.7171,
      city: 'Smallville',
      vendor: 'ChargeVendor',
    });
    const ids = await new HistoryKeys(handle.db).fieldIds(['batteryLevel', 'batteryCapacity']);
    const at = new Date('2026-11-07T15:00:00Z');
    await handle.db.insert(stateChanges).values([
      { vehicleSeq: vehicle!.seq, fieldId: ids.get('batteryLevel')!, at, num: 61.5 },
      { vehicleSeq: vehicle!.seq, fieldId: ids.get('batteryCapacity')!, at, num: 88 },
    ]);
    await handle.db.insert(stateHeartbeats).values({ vehicleSeq: vehicle!.seq, at });
  });

  const save = (over: Partial<AskSettingsUpdate> = {}) =>
    app.inject({
      method: 'PUT',
      url: '/api/settings/ask',
      payload: { enabled: true, baseUrl, model: 'test-model', ...over },
    });
  /** Asked with the settings as saved, unless told otherwise. */
  const question = async (
    content: string,
    vehicleId = VEHICLE,
    shown: object = {},
    headers: Record<string, string> = {},
  ) => {
    const { includePersonal, baseUrl } = (await app.inject({ url: '/api/settings/ask' })).json();
    return app.inject({
      method: 'POST',
      url: `/api/vehicles/${vehicleId}/ask`,
      headers,
      payload: {
        messages: [{ role: 'user', content }],
        tz: 'America/New_York',
        baseUrl,
        includePersonal,
        ...shown,
      },
    });
  };
  /** What the model was told by its last lookup. */
  const lastResult = () =>
    JSON.parse(received.at(-1)!.body.messages.findLast((m) => m.role === 'tool')!.content);

  it('is off until set up, and never sends the key back', async () => {
    const settings = async () => (await app.inject({ url: '/api/settings/ask' })).json();
    expect(await settings()).toEqual({
      enabled: false,
      baseUrl: '',
      model: '',
      hasKey: false,
      includePersonal: false,
    });
    expect((await question('Hi')).statusCode).toBe(409);
    expect(received).toHaveLength(0);

    const saved = await save({ apiKey: 'sk-secret' });
    expect(saved.json()).toEqual({
      enabled: true,
      baseUrl,
      model: 'test-model',
      hasKey: true,
      includePersonal: true,
    });
    const [row] = await handle.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'ask_settings'));
    expect(row!.value).not.toContain('sk-secret');
    expect(saved.body).not.toContain('sk-secret');
  });

  it('keeps a saved key for its server only', async () => {
    await save({ apiKey: 'sk-secret' });
    expect((await save()).json().hasKey).toBe(true);
    await question('Hi');
    expect(received.at(-1)!.headers.authorization).toBe('Bearer sk-secret');

    expect((await save({ baseUrl: 'http://other.example/v1' })).json().hasKey).toBe(false);
    await save({ apiKey: 'sk-secret' });
    expect((await save({ apiKey: null })).json().hasKey).toBe(false);
  });

  it('answers from what it looked up, and shows it', async () => {
    await save();
    replies = [
      { content: '', tool_calls: [call('drive_stats', RANGE)] },
      { content: '<think>10 it is</think>\nYou drove 10 miles.' },
    ];
    const res = await question('How far in November?');
    const body = res.json() as AskAnswerDto;
    expect(body.answer).toBe('You drove 10 miles.');
    expect(body.trace).toMatchObject([
      { type: 'lookup', label: 'Drive totals', args: RANGE, error: null },
      { type: 'thinking', text: '10 it is' },
    ]);
    expect(body.sources).toHaveLength(1);
    expect(body.sources[0]).toMatchObject({
      label: 'Drive totals',
      result: { groups: [{ drives: 1, distance: 10, efficiency: 2.5 }] },
    });
    expect(lastResult()).toEqual(body.sources[0]!.result);
  });

  it('tells the page which drives and charges it listed, but not the model', async () => {
    await save();
    replies = [{ tool_calls: [call('list_drives', RANGE), call('list_charges', RANGE, 'c2')] }];
    const { sources } = (await question('What did I do?')).json() as AskAnswerDto;
    expect(sources.map((s) => s.activities)).toEqual([
      { kind: 'drive', records: [{ id: 1, startedAt: '2026-11-05T15:00:00.000Z' }] },
      { kind: 'charge', records: [{ id: 1, startedAt: '2026-11-06T15:00:00.000Z' }] },
    ]);
    expect(lastResult()).toEqual(sources[1]!.result);
    expect(JSON.stringify(received)).not.toContain('activities');
    expect(JSON.stringify(received)).not.toContain('2026-11-05T15:00');
  });

  it('prices home charging at the saved rate without saying where home is', async () => {
    await save();
    replies = [{ tool_calls: [call('charging_stats', { ...RANGE, group_by: 'home_away' })] }];
    await question('What did home charging cost?');
    expect(lastResult().groups).toMatchObject([{ group: 'home', estimated_cost: 10 }]);
  });

  const askEverything = async () => {
    replies = [
      {
        tool_calls: Object.keys(ASK_TOOLS).map((name, i) =>
          call(name, name === 'vehicle_status' ? {} : RANGE, `c${i}`),
        ),
      },
    ];
    const res = await question('Tell me everything');
    expect((res.json() as AskAnswerDto).sources).toHaveLength(Object.keys(ASK_TOOLS).length);
    return JSON.stringify(received.map((r) => r.body));
  };

  it('sends no names, places, coordinates or VIN when they are left out', async () => {
    await save({ includePersonal: false });
    const sent = await askEverything();
    expect(sent).toContain('61.5');
    for (const secret of SECRETS) expect(sent).not.toContain(secret);
    expect(sent).not.toMatch(/end_place|to_place|start_time/);

    // Asking for them anyway gets nowhere.
    replies = [
      { tool_calls: [call('drive_stats', { ...RANGE, group_by: 'end_place' })] },
      { tool_calls: [call('list_drives', { ...RANGE, to_place: 'Secret' })] },
    ];
    await question('Where?');
    const after = JSON.stringify(received.map((r) => r.body));
    for (const secret of SECRETS) expect(after).not.toContain(secret);
  });

  it('sends places and names when they are included, but never coordinates or the VIN', async () => {
    await save({ includePersonal: true });
    const sent = await askEverything();
    for (const name of ['Pet Name', 'Alex Driver', 'Grandma House', '12 Hidden Lane']) {
      expect(sent).toContain(name);
    }
    for (const secret of ['VIN0SECRET', '42.4242', '71.7171']) expect(sent).not.toContain(secret);
  });

  it('labels no place with its coordinates when addresses are not looked up', async () => {
    await handle.db
      .insert(appSettings)
      .values({ key: 'outside_lookups', value: '{"addresses":false,"weather":false}' });
    await handle.db.delete(savedLocations);
    await handle.db.update(drives).set({ startPlace: null, startAddress: null });
    await save({ includePersonal: true });
    replies = [{ tool_calls: [call('list_drives', RANGE)] }];
    await question('Where was I?');
    expect(lastResult().drives[0]).toMatchObject({ from: null, start_time: '10:00' });
    expect(JSON.stringify(received)).not.toMatch(/42\.42|71\.71/);
  });

  it('finds and groups drives and charges by place and driver', async () => {
    await save({ includePersonal: true });
    const result = async (name: string, args: object) => {
      replies = [{ tool_calls: [call(name, { ...RANGE, ...args })] }];
      await question('Where?');
      return lastResult();
    };
    const found = (args: object) => result('list_drives', args).then((r) => r.matching_drives);
    expect(await found({ from_place: 'grandma' })).toBe(1);
    expect(await found({ from_place: 'hidden lane', driver: 'alex' })).toBe(1);
    expect(await found({ to_place: 'grandma' })).toBe(0);
    expect(await found({ driver: 'Sam' })).toBe(0);
    expect((await result('drive_stats', { group_by: 'driver' })).groups).toMatchObject([
      { group: 'Alex Driver', drives: 1 },
    ]);
    expect((await result('charging_stats', { group_by: 'place' })).groups).toMatchObject([
      { group: 'Grandma House', charges: 1 },
    ]);
    expect((await result('charging_stats', { place: 'nowhere' })).groups).toEqual([]);
  });

  it('knows home by any name, and shows what narrowed the figures', async () => {
    await save({ includePersonal: true });
    replies = [
      { tool_calls: [call('drive_stats', { ...RANGE, from_place: 'home' })] },
      { tool_calls: [call('charging_stats', { ...RANGE, place: 'Home' })] },
    ];
    const { sources } = (await question('How often from home?')).json() as AskAnswerDto;
    expect(sources[0]!.result).toMatchObject({
      only_those: 'started at "home"',
      groups: [{ drives: 1 }],
    });
    expect(sources[1]!.result).toMatchObject({ only_those: 'at "Home"', groups: [{ charges: 1 }] });
    expect(received[0]!.body.messages[0]!.content).toContain('Grandma House (home)');
  });

  it.each(['1º de Mayo', 'Pier 39', '360 N 100 W, Logan'])(
    'still sends a name that only looks like a position: %s',
    async (name) => {
      await handle.db.update(savedLocations).set({ name });
      await save({ includePersonal: true });
      replies = [{ tool_calls: [call('list_drives', RANGE)] }];
      await question('Where from?');
      expect(lastResult().drives[0].from).toBe(name);
    },
  );

  it('refuses a form that showed older settings', async () => {
    await save({ includePersonal: false });
    const shown = { baseUrl, includePersonal: false };
    await save({ baseUrl: 'http://192.168.1.9/v1' });
    // Sharing was off when the page loaded, and wouldn't be kept for this server.
    const stale = await save({ model: 'newer', shown });
    expect(stale.statusCode).toBe(409);
    await save({ includePersonal: false });
    expect((await save({ shown: { baseUrl, includePersonal: true } })).statusCode).toBe(409);
    expect((await save({ model: 'newer', shown })).json()).toMatchObject({
      model: 'newer',
      includePersonal: false,
    });
  });

  it('changes one switch without putting older settings back', async () => {
    const flip = (payload: object) =>
      app.inject({ method: 'PATCH', url: '/api/settings/ask', payload });
    expect((await flip({ baseUrl, enabled: true })).statusCode).toBe(409);
    await save({ apiKey: 'sk-secret', includePersonal: false });
    // From a page that still shows places as included.
    expect((await flip({ baseUrl, enabled: false })).json()).toEqual({
      enabled: false,
      baseUrl,
      model: 'test-model',
      hasKey: true,
      includePersonal: false,
    });
    expect((await flip({ baseUrl: 'http://old/v1', includePersonal: true })).statusCode).toBe(409);
    expect((await flip({ baseUrl, model: 'other' })).statusCode).toBe(400);
    // Saving the form leaves out what wasn't chosen there.
    const { enabled: _enabled, ...rest } = { enabled: true, baseUrl, model: 'newer' };
    const saved = await app.inject({ method: 'PUT', url: '/api/settings/ask', payload: rest });
    expect(saved.json()).toMatchObject({ enabled: false, model: 'newer', includePersonal: false });
  });

  it('includes places and names by where the server is, until told otherwise', async () => {
    const included = async (over: Partial<AskSettingsUpdate>) =>
      (await save(over)).json().includePersonal;
    const cloud = 'https://models.example.com/v1';
    expect(await included({})).toBe(true);
    expect(await included({ includePersonal: false })).toBe(false);
    // Kept for the same server, and never carried to another.
    expect(await included({})).toBe(false);
    expect(await included({ includePersonal: true })).toBe(true);
    expect(await included({ baseUrl: cloud })).toBe(false);
    expect(await included({ baseUrl: cloud, includePersonal: true })).toBe(true);
    expect(await included({ baseUrl: 'https://other.example.com/v1' })).toBe(false);

    // Saved before there was a choice.
    for (const [address, expected] of [
      [baseUrl, true],
      [cloud, false],
    ] as const) {
      const value = JSON.stringify({ enabled: true, baseUrl: address, model: 'm', keyEnc: null });
      await handle.db.update(appSettings).set({ value }).where(eq(appSettings.key, 'ask_settings'));
      expect((await app.inject({ url: '/api/settings/ask' })).json().includePersonal).toBe(
        expected,
      );
    }
  });

  it('uses the latest capacity for a drive recorded without one', async () => {
    await handle.db.update(drives).set({ batteryCapacityKwh: null });
    await save();
    replies = [{ tool_calls: [call('drive_stats', RANGE)] }];
    await question('How efficient was I?');
    expect(lastResult().groups[0]).toMatchObject({ energy_used: 3.5, efficiency: 2.84 });
  });

  it("returns a model's thinking and extra fields with its calls, and keeps thinking out of the answer", async () => {
    await save();
    const extra = { ...call('vehicle_status', {}), extra_content: { signature: 'abc' } };
    replies = [
      { reasoning_content: 'let me look', tool_calls: [extra] },
      { reasoning_content: 'got it', content: 'stray thought</think>All good.' },
    ];
    const res = await question('Hi');
    expect(received.at(-1)!.body.messages.at(-2)).toMatchObject({
      reasoning_content: 'let me look',
      tool_calls: [{ extra_content: { signature: 'abc' } }],
    });
    const body = res.json() as AskAnswerDto;
    expect(body.answer).toBe('All good.');
    expect(body.trace).toMatchObject([
      { type: 'thinking', text: 'let me look' },
      { type: 'lookup', label: 'Latest status' },
      { type: 'thinking', text: 'got it' },
    ]);
    expect(res.body).not.toMatch(/stray|signature/);
  });

  const streamed = async (content: string) => {
    const res = await question(content, VEHICLE, {}, { accept: 'application/x-ndjson' });
    const events = res.body
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as AskStreamEvent);
    return { res, events };
  };

  it('tells of the work as it happens, then sends the answer whole', async () => {
    await save();
    const { index, ...first } = { index: 0, ...call('drive_stats', RANGE) };
    const args = first.function.arguments;
    const part = (more: object) => ({ tool_calls: [{ index, ...more }] });
    replies = [
      {
        deltas: [
          { reasoning: 'Look ' },
          { reasoning: 'it up' },
          part({ ...first, function: { name: 'drive_stats', arguments: args.slice(0, 9) } }),
          part({ function: { arguments: args.slice(9) } }),
        ],
      },
      { deltas: [{ reasoning: 'Ten' }, { content: 'You drove ' }, { content: '10 miles.' }] },
    ];
    const { res, events } = await streamed('How far in November?');
    expect(res.headers['content-type']).toBe('application/x-ndjson');
    expect(received[0]!.body.stream).toBe(true);
    const ms = expect.any(Number) as number;
    const trace = [
      { type: 'thinking', text: 'Look it up', ms },
      { type: 'lookup', label: 'Drive totals', args: RANGE, error: null, ms },
      { type: 'thinking', text: 'Ten', ms },
    ];
    expect(events.slice(0, -1)).toEqual([
      { type: 'thinking', text: 'Look ' },
      { type: 'thinking', text: 'it up' },
      { type: 'step', step: trace[0] },
      { type: 'lookup', label: 'Drive totals', args: RANGE },
      { type: 'step', step: trace[1] },
      { type: 'thinking', text: 'Ten' },
      { type: 'step', step: trace[2] },
      { type: 'writing' },
    ]);
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      answer: {
        answer: 'You drove 10 miles.',
        trace,
        sources: [{ label: 'Drive totals', result: { groups: [{ distance: 10 }] } }],
      },
    });
  });

  it('keeps thinking left in a streamed answer out of it', async () => {
    await save();
    replies = [{ deltas: [{ content: '<th' }, { content: 'ink>hm' }, { content: '</think>Yes' }] }];
    const { events } = await streamed('Hi');
    expect(events.map((e) => e.type)).toEqual(['writing', 'step', 'done']);
    expect(events.at(-1)).toMatchObject({
      answer: { answer: 'Yes', trace: [{ type: 'thinking', text: 'hm' }] },
    });
  });

  it('shows a lookup that came to nothing, and why', async () => {
    await save();
    replies = [
      { tool_calls: [call('drive_stats', { from: '2026-02-30', to: '2026-03-01' })] },
      { tool_calls: [{ id: 'x', function: { name: 'drive_stats', arguments: '{oops' } }] },
    ];
    const { trace } = (await question('Hi')).json() as AskAnswerDto;
    expect(trace).toMatchObject([
      { label: 'Drive totals', error: expect.stringContaining('not a real date') },
      { label: 'Drive totals', args: {}, error: expect.stringContaining('not valid JSON') },
    ]);
  });

  it('answers whole when the server cannot stream', async () => {
    await save();
    replies = [{ content: 'Whole.' }];
    expect((await streamed('Hi')).events).toMatchObject([
      { type: 'done', answer: { answer: 'Whole.' } },
    ]);
    received = [];
    replies = [{ status: 400, body: '{"error":"cannot stream"}' }, { content: 'Whole.' }];
    expect((await streamed('Hi')).events).toMatchObject([{ type: 'done' }]);
    expect(received.map((r) => r.body.stream)).toEqual([true, undefined]);
  });

  it('says what went wrong, by status until something was sent and in the stream after', async () => {
    await save();
    replies = [{ status: 404, body: '' }];
    const { res } = await streamed('Hi');
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toContain('404');
    replies = [{ deltas: [{ content: 'Half an' }], cut: true }];
    expect((await streamed('Hi')).events).toEqual([
      { type: 'writing' },
      { type: 'error', error: expect.stringContaining('before the answer was finished') },
    ]);
  });

  it('refuses a conversation held under other settings, before the model hears of it', async () => {
    await save({ includePersonal: false });
    for (const shown of [{ baseUrl: 'http://192.168.1.9/v1' }, { includePersonal: true }]) {
      const res = await question('And 12 Hidden Lane?', VEHICLE, shown);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toContain('settings for this page have changed');
    }
    expect(received).toHaveLength(0);
  });

  it('refuses filters a lookup does not have, rather than ignoring them', async () => {
    await save({ includePersonal: false });
    replies = [
      { tool_calls: [call('drive_stats', { ...RANGE, drive_mode: 'Conserve' })] },
      { tool_calls: [call('list_drives', { ...RANGE, to_place: 'Work' })] },
      { tool_calls: [call('vehicle_status', { vehicle: 'other' })] },
    ];
    const res = await question('How far in Conserve?');
    expect((res.json() as AskAnswerDto).sources).toEqual([]);
    const results = received.at(-1)!.body.messages.filter((m) => m.role === 'tool');
    expect(results).toHaveLength(3);
    for (const { content } of results) expect(JSON.parse(content).error).toMatch(/unrecognized/i);
  });

  it('splits a drive by the modes it was driven in', async () => {
    const ids = await new HistoryKeys(handle.db).fieldIds(['driveMode']);
    const [vehicle] = await handle.db.select().from(vehicles);
    await handle.db.insert(stateChanges).values({
      vehicleSeq: vehicle!.seq,
      fieldId: ids.get('driveMode')!,
      at: new Date('2026-11-05T15:03:00Z'),
      value: 'distance',
    });
    await save();
    replies = [{ tool_calls: [call('drive_stats', { ...RANGE, group_by: 'drive_mode' })] }];
    await question('Which mode?');
    expect(lastResult().groups).toMatchObject([
      { group: 'All-Purpose', distance: 1 },
      { group: 'Conserve', distance: 9 },
    ]);
  });

  it('turns away dates far outside the data at once', async () => {
    await save();
    const ancient = { from: '0200-01-01', to: '0200-01-02' };
    replies = [{ tool_calls: [call('parked_energy', ancient), call('drive_stats', ancient)] }];
    await question('Hi');
    expect(lastResult().error).toContain('outside the years with data');
  });

  it.each([
    'Dropped Pin (42.4242, -71.7171)',
    'Lat: 42.4242, Lng: -71.7171',
    'Pin 42.4242 North, 71.7171 West',
    'Pin 42,4242; -71,7171',
    `Dropped pin 42°25'27"N 71°43'01"W`,
    `Pin 42º25'27"N 71º43'01"W`,
    'N 42 25.452 W 71 43.026',
    'Dropped pin 42 25 27 N 71 43 01 W',
    '42.4242%2C-71.7171',
    'Pin 42.4242 degrees north, 71.7171 degrees west',
    'Pin 42.4,-71',
    'Pin 87JC42F7+42',
  ])('sends no place that is really a position: %s', async (name) => {
    await handle.db.update(savedLocations).set({ name });
    await handle.db.update(drives).set({
      endLat: 43.1,
      endLon: -72.1,
      destinationName: name,
      destinationLat: 43.1,
      destinationLon: -72.1,
    });
    await save({ includePersonal: true });
    replies = [{ tool_calls: [call('list_drives', RANGE)] }];
    await question('Where to?');
    expect(lastResult().drives[0]).toMatchObject({ from: null, to: null });
    expect(JSON.stringify(received)).not.toMatch(/Pin |N 42|42[.,°º ]|71[.,°º ]/);
  });

  it('limits the size of a reply and the lookups for a question', async () => {
    await save();
    replies = [{ status: 200, body: 'x'.repeat(9 * 1024 * 1024) }];
    expect((await question('Hi')).json().error).toContain('too large');

    received = [];
    const many = Array.from({ length: 8 }, (_, i) => call('vehicle_status', {}, `c${i}`));
    replies = Array.from({ length: 8 }, () => ({ tool_calls: many }));
    expect((await question('Hi')).json().error).toContain('too many lookups');
    expect(received).toHaveLength(4);
  });

  it('answers only a few questions at once', async () => {
    await save();
    const asked = await Promise.all(Array.from({ length: 6 }, () => question('Hi')));
    const codes = asked.map((res) => res.statusCode);
    expect(codes.filter((code) => code === 200).length).toBeGreaterThanOrEqual(3);
    expect(codes.every((code) => code === 200 || code === 429)).toBe(true);
    expect((await question('Hi')).statusCode).toBe(200);
  });

  it('gives a wrong call back to the model to correct', async () => {
    await save();
    replies = [
      { tool_calls: [call('drop_tables', {})] },
      { tool_calls: [call('drive_stats', { from: '2026-02-30', to: '2026-03-01' })] },
      { tool_calls: [call('drive_stats', { from: '2026-03-02', to: '2026-03-01' })] },
      { tool_calls: [{ id: 'x', function: { name: 'drive_stats', arguments: '{oops' } }] },
    ];
    const res = await question('Hi');
    expect(res.statusCode).toBe(200);
    expect((res.json() as AskAnswerDto).sources).toEqual([]);
    const errors = received
      .at(-1)!
      .body.messages.filter((m) => m.role === 'tool')
      .map((m) => (JSON.parse(m.content) as { error: string }).error);
    expect(errors).toHaveLength(4);
    expect(errors[0]).toContain('no function called');
    expect(errors[1]).toContain('not a real date');
  });

  it('runs lookups where Postgres refuses to write', async () => {
    const write = readOnly(handle.db, (db) =>
      db.update(vehicles).set({ name: 'Changed' }).where(eq(vehicles.id, VEHICLE)),
    );
    await expect(write).rejects.toMatchObject({
      cause: { message: expect.stringContaining('read-only transaction') },
    });
    const [row] = await handle.db.select().from(vehicles);
    expect(row!.name).toBe('Pet Name');
  });

  it('gives up on a model that only ever looks things up, or says nothing', async () => {
    await save();
    replies = Array.from({ length: 20 }, () => ({ tool_calls: [call('vehicle_status', {})] }));
    const looping = await question('Hi');
    expect(looping.statusCode).toBe(502);
    expect(received).toHaveLength(8);

    replies = [{ content: '' }, { content: ' ' }];
    expect((await question('Hi')).json().error).toContain('empty answer');
  });

  it("says what's wrong with the model's server, and follows no redirects", async () => {
    await save({ apiKey: 'sk-secret' });
    replies = [{ status: 401, body: '' }];
    expect((await question('Hi')).json().error).toContain('refused the API key');
    replies = [{ status: 404, body: '{"error":{"message":"model not found"}}' }];
    expect((await question('Hi')).json().error).toContain('404: model not found');
    replies = [{ status: 200, body: '<html>' }];
    expect((await question('Hi')).json().error).toContain('OpenAI-compatible');
    received = [];
    replies = [{ status: 307, body: '', location: `${baseUrl}/elsewhere` }];
    expect((await question('Hi')).statusCode).toBe(502);
    expect(received).toHaveLength(1);
  });

  it('tests a model by having it call a function, sending no vehicle data', async () => {
    const test = async () =>
      (
        await app.inject({
          method: 'POST',
          url: '/api/settings/ask/test',
          payload: { enabled: true, baseUrl, model: 'test-model' },
        })
      ).json();
    replies = [{ tool_calls: [call('connection_check', {})] }];
    expect(await test()).toEqual({ ok: true, error: null });
    // The result goes back too, as some servers only fail there.
    expect(received.at(-1)!.body.messages.at(-1)!.role).toBe('tool');
    replies = [{ tool_calls: [call('connection_check', {})] }, { status: 400, body: '' }];
    expect((await test()).ok).toBe(false);
    replies = [{ content: 'Sure!' }];
    expect((await test()).error).toContain("didn't call a function");
    expect(JSON.stringify(received)).not.toContain('61.5');
  });

  it('lists the models that can call functions, for the address as entered', async () => {
    const list = async (payload: object) =>
      (await app.inject({ method: 'POST', url: '/api/settings/ask/models', payload })).json();
    const data = [
      { id: 'zeta' },
      { id: 'models/alpha' },
      { id: 'text-embedding-3' },
      { id: 'router-yes', supported_parameters: ['tools'] },
      { id: 'router-no', supported_parameters: ['stop'] },
      { id: 'local-yes', labels: ['chat', 'tool-calling'] },
      { id: 'local-no', labels: ['image'] },
    ];
    replies = [{ status: 200, body: JSON.stringify({ data }) }];
    expect(await list({ baseUrl, apiKey: 'sk-new' })).toEqual({
      models: ['alpha', 'local-yes', 'router-yes', 'zeta'],
      error: null,
    });
    expect(received[0]).toMatchObject({
      path: '/v1/models',
      headers: { authorization: 'Bearer sk-new' },
      body: null,
    });

    replies = [{ status: 401, body: '' }];
    expect((await list({ baseUrl })).error).toContain('needs an API key');
    replies = [{ status: 200, body: '{}' }];
    expect((await list({ baseUrl })).error).toContain("Type the model's name");
    expect((await list({ baseUrl: 'nope' })).error).toContain('full address');
  });

  it("refuses TeslaMate vehicles and conversations that don't end in a question", async () => {
    await save();
    expect((await question('Hi', 'tm-1')).statusCode).toBe(400);
    const res = await app.inject({
      method: 'POST',
      url: `/api/vehicles/${VEHICLE}/ask`,
      payload: {
        messages: [{ role: 'assistant', content: 'Hi' }],
        tz: 'UTC',
        baseUrl,
        includePersonal: true,
      },
    });
    expect(res.statusCode).toBe(400);
    expect(received).toHaveLength(0);
  });
});
