/** What Rivian's charge counters had when a charge began, for one they carry on from. */
import { and, desc, eq, gt, lt } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { chargingSessions } from '../db/schema.js';
import {
  type ChargeBreakdown,
  RVM_CHARGE_BREAKDOWN,
  decodeChargeBreakdown,
} from '../rivian/parallax/index.js';
import { pluggedInAt } from './charge-spans.js';
import type { ParallaxArchive } from './parallax-archive.js';

/**
 * The last breakdown before a charge that started at `startedAt`, when it's
 * from an earlier charge of the same plug-in. Null otherwise: counters start
 * over at a plug-in, so an earlier one's figures say nothing about this charge.
 */
export async function breakdownBefore(
  db: Db,
  archive: Pick<ParallaxArchive, 'latestAtOrBefore'>,
  vehicleId: string,
  startedAt: Date,
): Promise<ChargeBreakdown | null> {
  const pluggedAt = await pluggedInAt(db, vehicleId, startedAt);
  if (!pluggedAt) return null;
  const [earlier] = await db
    .select({ startedAt: chargingSessions.startedAt })
    .from(chargingSessions)
    .where(
      and(
        eq(chargingSessions.vehicleId, vehicleId),
        lt(chargingSessions.startedAt, startedAt),
        gt(chargingSessions.endedAt, pluggedAt),
      ),
    )
    .orderBy(desc(chargingSessions.startedAt))
    .limit(1);
  if (!earlier) return null;
  const message = await archive.latestAtOrBefore(vehicleId, RVM_CHARGE_BREAKDOWN, startedAt);
  // Older than that charge, it's from a plug-in before this one.
  if (!message || message.at < earlier.startedAt) return null;
  return decodeChargeBreakdown(message.payload);
}
