/**
 * Which earlier breakdown a charge can carry on from. Runs when
 * TEST_DATABASE_URL points at a disposable database (tables are truncated).
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, runMigrations } from '../db/client.js';
import { chargingSessions, stateChanges, vehicles } from '../db/schema.js';
import { RVM_CHARGE_BREAKDOWN } from '../rivian/parallax/index.js';
import { b64, float, int } from '../testing/protobuf.js';
import { breakdownBefore } from './breakdown-before.js';
import { HistoryKeys } from './history-keys.js';
import { ParallaxArchive } from './parallax-archive.js';
import { changeRows } from './state-history.js';

const url = process.env.TEST_DATABASE_URL;
const here = dirname(fileURLToPath(import.meta.url));

describe.skipIf(!url)('the breakdown before a charge, with Postgres', () => {
  let handle: ReturnType<typeof createDb>;
  let keys: HistoryKeys;
  let archive: ParallaxArchive;
  const UNPLUGGED = 'chrgr_sts_not_connected';
  const PLUGGED = 'chrgr_sts_connected_no_chrg';
  const CHARGING = 'chrgr_sts_connected_charging';

  async function statuses(readings: [string, string][]) {
    const changes = readings.map(([iso, value]) => ({
      field: 'chargerStatus',
      at: Date.parse(iso),
      value,
    }));
    await handle.db.insert(stateChanges).values(await changeRows(keys, 1, changes));
  }
  const charge = (from: string, to: string) =>
    handle.db
      .insert(chargingSessions)
      .values({ vehicleId: 'v1', startedAt: new Date(from), endedAt: new Date(to) });
  const sent = (iso: string, kwh: number, minutes: number) =>
    archive.ingest('v1', {
      rvm: RVM_CHARGE_BREAKDOWN,
      timestamp: Date.parse(iso),
      payload: b64([...float(1, kwh), ...int(6, minutes)]),
    });
  const before = async (iso: string) =>
    (await breakdownBefore(handle.db, archive, 'v1', new Date(iso)))?.chargingMinutes ?? null;

  beforeAll(async () => {
    await runMigrations(url!, join(here, '..', '..', 'drizzle'));
    handle = createDb(url!);
    await handle.sql`TRUNCATE state_fields, parallax_topics RESTART IDENTITY CASCADE`;
  });
  afterAll(async () => {
    await handle.sql.end();
  });
  beforeEach(async () => {
    await handle.sql`TRUNCATE vehicles RESTART IDENTITY CASCADE`;
    await handle.db.insert(vehicles).values({ id: 'v1', vin: 'VIN1' });
    keys = new HistoryKeys(handle.db);
    archive = new ParallaxArchive(handle.db, keys);
    // A night's charge, then the limit raised in the morning.
    await statuses([
      ['2026-11-01T03:43:00Z', PLUGGED],
      ['2026-11-01T08:00:00Z', CHARGING],
      ['2026-11-01T12:07:00Z', PLUGGED],
    ]);
    await charge('2026-11-01T08:00:00Z', '2026-11-01T12:07:00Z');
    await sent('2026-11-01T12:07:01Z', 28.3, 247);
  });

  it("is the earlier charge's last word, without unplugging in between", async () => {
    await statuses([['2026-11-01T15:41:00Z', CHARGING]]);
    await sent('2026-11-01T15:50:00Z', 29.3, 256); // this charge's own
    expect(await before('2026-11-01T15:41:01Z')).toBe(247);
  });

  it('is null after an unplug, even one the old figures were sent again after', async () => {
    await statuses([
      ['2026-11-01T13:00:00Z', UNPLUGGED],
      ['2026-11-01T18:00:00Z', PLUGGED],
      ['2026-11-01T18:10:00Z', CHARGING],
    ]);
    await sent('2026-11-01T18:00:05Z', 28.4, 247);
    expect(await before('2026-11-01T18:10:01Z')).toBeNull();
  });

  it('is null for the first charge of a plug-in', async () => {
    expect(await before('2026-11-01T08:00:00Z')).toBeNull();
  });
});
