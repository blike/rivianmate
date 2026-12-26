import { and, desc, eq, gte, isNotNull, isNull, lte, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { type Logger, silentLogger } from '../logger.js';
import {
  chargingCurvePoints,
  chargingSessions,
  tripActivities,
  wallboxReadings,
  wallboxes,
} from '../db/schema.js';
import type { RivianApi } from '../rivian/client.js';
import {
  type ChargeBreakdown,
  type ChargingGraphBar,
  type Decoded,
  type ParallaxMessage,
  batteryState,
  chargeBreakdown,
  chargerStateFromStatus,
  chargingGraph,
  chargingStatus,
  decodeMessage,
  isTopic,
  socSlider,
  timeEstimation,
} from '../rivian/parallax/index.js';
import {
  LiveSessionData,
  RivianRateLimitError,
  RivianUnauthenticatedError,
  type VehicleState,
} from '../rivian/types.js';
import { OBSERVED_SAMPLE_MS, POWER_MAX_AGE_MS } from './charging-curve.js';
import {
  BREAKDOWN_MATCH_MIN_S,
  RESTART_JOIN_MS,
  breakdownMatches,
  endsCharge,
  holdsCharge,
  isChargingState,
  ownBreakdown,
  stampedAt,
} from './charging-time.js';
import { LiveChargeState, type LiveSource } from './live-charging.js';
import { nearbySpot } from './locations.js';
import type { LiveBus } from './live-bus.js';
import { latestParallax } from './parallax-store.js';
import { type ResumableSession, closeTime } from './session-resume.js';
import { stateNumber, stateString } from './state-utils.js';

/** Wallbox readings are only interesting while a vehicle is plugged in. */
const WALLBOX_INTERVAL_MS = 15 * 60_000;
/**
 * Graph bars may predate the session's recorded start (we can start
 * watching mid plug-in). How far back the graph reaches is unconfirmed, so
 * older bars are dropped rather than risk attaching a previous session's.
 */
const GRAPH_LOOKBACK_MS = 12 * 3600_000;
/** Tolerance at a finished session's edges: a graph bar starts on Rivian's clock. */
const GRAPH_SLACK_MS = 10 * 60_000;
/**
 * Rivian's charging graph carries the charge so far and, after it, the
 * vehicle's forecast to the limit (SoC without power). A bar starting more
 * than this after the message was sent is forecast, not a reading.
 */
const GRAPH_CLOCK_SLACK_MS = 60_000;
/** How far apart a power reading and the SoC paired with it may be. */
const LIVE_SOC_MAX_GAP_MS = 5 * 60_000;
/** Finished sessions older than this don't take a breakdown. */
const BREAKDOWN_MAX_AGE_MS = 7 * 86_400_000;
/**
 * How far a closing message may fall below the stretch it closes and still
 * replace it: the last kWh before a pause can be a rounding step from the one
 * reported while charging.
 */
const STRETCH_RESTART_SLACK_KWH = 0.5;

interface OpenSession {
  id: number;
  startedAt: number;
  powerSum: number;
  powerCount: number;
  maxPowerKw: number;
  /** Seconds charged in finished stretches; the running one is `chargingSince`. */
  chargingSeconds: number;
  chargingSince: number | null;
  /** When charging last stopped, while the charge is paused. */
  pausedAt: number | null;
  /**
   * The totals counted before the stretch in progress: each finished stretch's
   * own where its counter restarted, and nothing where a counter ran on across
   * the pause and `stretch` holds the whole session.
   */
  finished: StretchTotals;
  /** What the stretch in progress has added over `finished`, as last reported. */
  stretch: StretchTotals;
  /** Minutes Rivian's counter had reached for `stretch` when it last reported. */
  stretchMinutes: number;
  /**
   * The last stretch banked into `finished`, kept so that a message arriving
   * after charging stopped replaces it rather than being counted again.
   */
  banked: { minutes: number; totals: StretchTotals } | null;
  /** Rivian's breakdown as it stood before this charge, which its counters can carry on from. */
  before: ChargeBreakdown | null;
  /** Whether a breakdown has reported on this session; the push feed's totals then stand aside. */
  hasBreakdown: boolean;
}

/** The totals a `charge_session_breakdown` carries, for one stretch or a session. */
interface StretchTotals {
  energyKwh: number;
  packKwh: number;
  thermalKwh: number;
  rangeAddedKm: number;
}

const NO_TOTALS: StretchTotals = Object.freeze({
  energyKwh: 0,
  packKwh: 0,
  thermalKwh: 0,
  rangeAddedKm: 0,
});

const addTotals = (a: StretchTotals, b: StretchTotals): StretchTotals => ({
  energyKwh: a.energyKwh + b.energyKwh,
  packKwh: a.packKwh + b.packKwh,
  thermalKwh: a.thermalKwh + b.thermalKwh,
  rangeAddedKm: a.rangeAddedKm + b.rangeAddedKm,
});

/** The totals a `charge_session_breakdown` reports. */
const totalsOf = (b: ChargeBreakdown): StretchTotals => ({
  energyKwh: b.totalKwh,
  packKwh: b.packKwh,
  thermalKwh: b.thermalKwh,
  rangeAddedKm: b.rangeAddedKm ?? 0,
});

/** What `a` has over `b`, never below zero: rounding can put a stretch over its own session. */
const subtractTotals = (a: StretchTotals, b: StretchTotals): StretchTotals => ({
  energyKwh: Math.max(0, a.energyKwh - b.energyKwh),
  packKwh: Math.max(0, a.packKwh - b.packKwh),
  thermalKwh: Math.max(0, a.thermalKwh - b.thermalKwh),
  rangeAddedKm: Math.max(0, a.rangeAddedKm - b.rangeAddedKm),
});

/** What vehicle state says about charging, timed by Rivian's stamps. */
interface PlugReading {
  plugged: boolean;
  /** When the plug state was stamped (the unplug time on an unplug delta). */
  pluggedAt: number;
  charging: boolean;
  chargingAt: number;
  /** Vehicle `chargerState`; null when the reading doesn't carry it. */
  chargerState: string | null;
  /** Minutes the vehicle counts to the end of the charge. */
  minutesLeft: number | null;
  soc: number | null;
}

/**
 * Records one session per charge: it opens when charging starts and closes
 * when it stops for good, so raising the limit after a charge completes,
 * without unplugging, is a second charge. A pause the car means to resume
 * from stays in the session (see `holdsCharge`), as does a restart moments
 * after a stop that wasn't final. Plugged in and waiting is no session.
 * Vehicle state supplies the charger state, time spent charging and SOC.
 * The power curve comes from Parallax's charging graph; the legacy
 * `chargingSession` push feed, when Rivian sends it, adds energy and cost.
 *
 * Nothing here polls Rivian while the vehicle is unplugged; while plugged
 * in, only wallbox readings are refreshed.
 */
export class ChargingMonitor {
  private timer?: NodeJS.Timeout;
  private running = false;
  private pluggedIn = new Set<string>();
  /** Vehicles whose plug state we've seen; until then the push feed decides. */
  private plugKnown = new Set<string>();
  private lastWallboxPollAt = 0;
  private openSessions = new Map<string, OpenSession>();
  /**
   * Each vehicle's last ended charge, until the next one opens: its closing
   * breakdown can arrive after it ends, and a restart moments later rejoins it.
   */
  private ended = new Map<string, { open: OpenSession; endedAt: number; final: boolean }>();
  /** Sessions a previous run left open, awaiting proof they're still going. */
  private resumable = new Map<string, ResumableSession>();
  private lastWallboxReading = new Map<string, string>();
  /** Per-vehicle serialization so pushes and polls never race an insert. */
  private chains = new Map<string, Promise<void>>();
  /** Rivian vehicle ids (from getUserInfo, not VINs). */
  private vehicles = new Set<string>();
  private latestLocation = new Map<string, { lat: number; lon: number }>();
  /** Live readings from every source, merged field by field. */
  private live = new Map<string, LiveChargeState>();
  /** What was last emitted per vehicle, so repeats aren't re-sent. */
  private liveSent = new Map<string, string>();
  /** When each vehicle's curve was last sampled. */
  private lastSample = new Map<string, number>();

  /** Rivian rejected credentials even after a session rotation. */
  onAuthFailure?: () => void;
  /** A REST call succeeded with the current credentials. */
  onAuthOk?: () => void;
  /** A recorded session just ended (e.g. to sync Rivian's history). */
  onSessionEnded?: (vehicleId: string) => void;
  /** A session was just recorded (e.g. to name where it is). */
  onSessionStarted?: (vehicleId: string) => void;
  /** Rivian's last breakdown from an earlier charge of the plug-in a charge started in. */
  breakdownBefore?: (vehicleId: string, startedAt: Date) => Promise<ChargeBreakdown | null>;

  constructor(
    private readonly db: Db,
    private readonly api: RivianApi,
    private readonly bus: LiveBus,
    private readonly log: Logger = silentLogger,
    private readonly now: () => number = Date.now,
  ) {}

  setVehicles(vehicleIds: string[]): void {
    this.vehicles = new Set(vehicleIds);
  }

  noteLocation(vehicleId: string, lat: number, lon: number): void {
    this.latestLocation.set(vehicleId, { lat, lon });
  }

  /**
   * Vehicle state from the monitor: plug state, charger state and battery
   * level. Ignored until the plug state is known.
   */
  noteState(vehicleId: string, state: VehicleState): void {
    const status = stateString(state, 'chargerStatus');
    if (status === null) return;
    const now = this.now();
    const soc = stateNumber(state, 'batteryLevel');
    const chargerState = stateString(state, 'chargerState');
    const minutesLeft = stateNumber(state, 'timeToEndOfCharge');
    this.observe(vehicleId, 'state', stampedAt(state, 'chargerState', now), [
      ['chargerState', chargerState],
      ['soc', soc],
    ]);
    if (minutesLeft != null) {
      this.observe(vehicleId, 'state', stampedAt(state, 'timeToEndOfCharge', now), [
        ['secondsLeft', minutesLeft * 60],
      ]);
    }
    this.applyPlugReading(vehicleId, {
      plugged: status !== 'chrgr_sts_not_connected',
      pluggedAt: stampedAt(state, 'chargerStatus', now),
      charging: isChargingState(chargerState),
      chargingAt: stampedAt(state, 'chargerState', now),
      chargerState,
      minutesLeft,
      soc: stateNumber(state, 'batteryLevel'),
    });
  }

  /** Plug state alone (no charger state or SOC). */
  setPluggedIn(vehicleId: string, pluggedIn: boolean): void {
    const now = this.now();
    this.applyPlugReading(vehicleId, {
      plugged: pluggedIn,
      pluggedAt: now,
      charging: false,
      chargingAt: now,
      chargerState: null,
      minutesLeft: null,
      soc: null,
    });
  }

  private applyPlugReading(vehicleId: string, reading: PlugReading): void {
    this.plugKnown.add(vehicleId);
    const wasPlugged = this.pluggedIn.has(vehicleId);
    if (reading.plugged) this.pluggedIn.add(vehicleId);
    else this.pluggedIn.delete(vehicleId);
    void this.enqueue(vehicleId, () => this.processPlugReading(vehicleId, reading));
    if (wasPlugged !== reading.plugged) this.reschedule();
  }

  /**
   * Parallax messages. The charging graph becomes the session's power curve;
   * the charge breakdown splits its energy into pack and heating/cooling.
   * Rivian keeps the last session's graph after it ends and sends it on
   * subscribe, so bars go to the open session, or else to the finished
   * session they fall within.
   */
  ingestParallax(
    vehicleId: string,
    message: ParallaxMessage,
    decoded: Decoded | null = decodeMessage(message),
  ): Promise<void> {
    const at = parallaxTime(message.timestamp) ?? this.now();
    if (isTopic(decoded, timeEstimation)) {
      // Empty once charging stops; null then means no estimate.
      const minutes = decoded.value?.minutesRemaining || null;
      this.observe(vehicleId, 'parallax', at, [
        ['secondsLeft', minutes == null ? null : minutes * 60],
      ]);
      return Promise.resolve();
    }
    if (isTopic(decoded, batteryState)) {
      const battery = decoded.value;
      if (battery?.soc != null) {
        this.observe(vehicleId, 'parallax', at, [
          ['soc', battery.soc],
          ...(battery.capacityKwh != null ? [['capacityKwh', battery.capacityKwh] as const] : []),
        ]);
      }
      return Promise.resolve();
    }
    if (isTopic(decoded, chargingStatus)) {
      const state = decoded.value && chargerStateFromStatus(decoded.value);
      if (state) this.observe(vehicleId, 'parallax', at, [['chargerState', state]]);
      return Promise.resolve();
    }
    if (isTopic(decoded, socSlider)) {
      const slider = decoded.value;
      if (slider) this.observe(vehicleId, 'parallax', at, [['socLimit', slider.limit]]);
      return Promise.resolve();
    }
    if (isTopic(decoded, chargeBreakdown)) {
      const breakdown = decoded.value;
      if (!breakdown || breakdown.totalKwh <= 0) return Promise.resolve();
      return this.enqueue(vehicleId, () => this.applyBreakdown(vehicleId, breakdown, at));
    }
    if (!isTopic(decoded, chargingGraph)) return Promise.resolve();
    const bars = decoded.value ?? [];
    if (bars.length === 0) return Promise.resolve();
    const sentAt = graphSentAt(message.timestamp, bars[0]!.startMs, this.now());
    const recorded = bars.filter((b) => b.startMs <= sentAt + GRAPH_CLOCK_SLACK_MS);
    const forecast = bars.filter((b) => b.startMs > sentAt + GRAPH_CLOCK_SLACK_MS);
    return this.enqueue(vehicleId, async () => {
      const target = await this.graphTarget(vehicleId, bars[0]!.startMs, bars.at(-1)!.startMs);
      if (!target) return;
      const open = target.id === this.openSessions.get(vehicleId)?.id;
      // The forecast belongs to a charge in progress, and each message
      // replaces the last one's.
      if (open) await this.replaceForecast(target.id, forecast);
      const inWindow = recorded.filter((b) => b.startMs >= target.from && b.startMs <= target.to);
      const { points, last } = graphPoints(inWindow, sentAt);
      const rows = points.map((p) => ({ sessionId: target.id, source: 'graph' as const, ...p }));
      if (rows.length === 0) return;
      // The latest bar that carries power, timed by its end (or its start
      // while it's still running). The breakdown's live power is fresher.
      const latest = inWindow.filter((b) => b.powerKw != null).at(-1);
      if (latest && open) {
        this.observe(vehicleId, 'parallax', latest.endMs ?? latest.startMs, [
          ['powerKw', latest.powerKw],
        ]);
      }
      // The message is the record from its first bar on: Rivian re-buckets
      // the graph as a charge grows (1, then 16, then 32 minute bars), and
      // points from the old bars would be left between the new ones.
      const from = new Date(inWindow[0]!.startMs);
      const lastAt = last?.ts ?? null;
      await this.db.transaction(async (tx) => {
        await tx
          .delete(chargingCurvePoints)
          .where(
            and(
              eq(chargingCurvePoints.sessionId, target.id),
              eq(chargingCurvePoints.source, 'graph'),
              gte(chargingCurvePoints.ts, from),
            ),
          );
        await tx.insert(chargingCurvePoints).values(rows);
        // Per bar: the closing point repeats the last bar's power.
        const bars = sql`session_id = ${target.id} AND source = 'graph'${
          lastAt ? sql` AND ts <> ${lastAt.toISOString()}::timestamptz` : sql``
        }`;
        await tx
          .update(chargingSessions)
          .set({
            maxPowerKw: sql`(SELECT MAX(power_kw) FROM charging_curve_points WHERE ${bars})`,
            avgPowerKw: sql`(SELECT AVG(power_kw) FROM charging_curve_points WHERE ${bars} AND power_kw > 0)`,
          })
          .where(eq(chargingSessions.id, target.id));
      });
    });
  }

  /** Swaps a charge's stored forecast for the latest one (none clears it). */
  private async replaceForecast(
    sessionId: number,
    bars: readonly ChargingGraphBar[],
  ): Promise<void> {
    await this.db
      .delete(chargingCurvePoints)
      .where(
        and(
          eq(chargingCurvePoints.sessionId, sessionId),
          eq(chargingCurvePoints.source, 'forecast'),
        ),
      );
    const rows = bars
      .filter((b) => b.soc != null)
      .map((b) => ({
        sessionId,
        source: 'forecast' as const,
        ts: new Date(b.startMs),
        powerKw: b.powerKw,
        soc: b.soc,
      }));
    if (rows.length > 0)
      await this.db.insert(chargingCurvePoints).values(rows).onConflictDoNothing();
  }

  /** Stores a session's totals as they now stand. */
  private async writeTotals(
    open: OpenSession,
    totals: StretchTotals,
    b: ChargeBreakdown,
  ): Promise<void> {
    await this.db
      .update(chargingSessions)
      .set({
        packKwh: totals.packKwh,
        thermalKwh: totals.thermalKwh,
        energyKwh: totals.energyKwh,
        ...(b.rangeAddedKm != null ? { rangeAddedKm: totals.rangeAddedKm } : {}),
      })
      .where(eq(chargingSessions.id, open.id));
  }

  /** The breakdown a charge starting at `startedAt` may carry on from; null when unknown. */
  private async loadBreakdownBefore(
    vehicleId: string,
    startedAt: number,
  ): Promise<ChargeBreakdown | null> {
    try {
      return (await this.breakdownBefore?.(vehicleId, new Date(startedAt))) ?? null;
    } catch (err) {
      this.log.warn({ err, vehicleId }, 'reading the previous charge breakdown failed');
      return null;
    }
  }

  /**
   * A breakdown's power and range rate. They only mean something while
   * charging; otherwise they're the last ones. Readings the message doesn't
   * carry stay unknown.
   */
  private liveRates(
    vehicleId: string,
    b: ChargeBreakdown,
  ): (readonly ['powerKw' | 'rangeKmPerHour', number])[] {
    if (!this.liveState(vehicleId).isCharging(this.now())) return [];
    return [
      ...(b.powerKw != null ? [['powerKw', b.powerKw] as const] : []),
      ...(b.rangeKmPerHour != null ? [['rangeKmPerHour', b.rangeKmPerHour] as const] : []),
    ];
  }

  private async applyBreakdown(
    vehicleId: string,
    sent: ChargeBreakdown,
    at: number,
  ): Promise<void> {
    // A charge that just ended still takes its closing message.
    const open = this.openSessions.get(vehicleId) ?? this.ended.get(vehicleId)?.open;
    if (open) {
      // Time charged in the stretch the message is for, and in the whole session.
      const running = open.chargingSince !== null ? (this.now() - open.chargingSince) / 1000 : null;
      const elapsed = running ?? (open.banked?.minutes ?? 0) * 60;
      const sessionSeconds = open.chargingSeconds + (running ?? 0);
      const b = ownBreakdown(sent, open.before, sessionSeconds, elapsed);
      const matches = (seconds: number) => breakdownMatches(b.chargingMinutes, seconds);
      const counted = b.chargingMinutes * 60;
      const totals = totalsOf(b);

      if (open.chargingSince === null) {
        // Nothing is charging, so the only message that belongs here is the last
        // word on the stretch just finished: it replaces what that stretch had
        // (a re-send repeats it) instead of adding a second copy of it.
        const banked = open.banked;
        if (!banked || !matches(elapsed)) return;
        if (b.totalKwh + STRETCH_RESTART_SLACK_KWH < banked.totals.energyKwh) return;
        // A message that carries no range says nothing about it, so the stretch
        // keeps what it had rather than losing it.
        const closing: StretchTotals = {
          ...totals,
          rangeAddedKm: b.rangeAddedKm ?? banked.totals.rangeAddedKm,
        };
        open.finished = addTotals(subtractTotals(open.finished, banked.totals), closing);
        open.banked = { minutes: b.chargingMinutes, totals: closing };
        await this.writeTotals(open, open.finished, b);
        this.observe(vehicleId, 'parallax', at, [['energyKwh', open.finished.energyKwh]]);
        return;
      }

      // The counter restarts with each stretch, so it is the stretch in progress
      // it has to match, not the session's charging time: a session that paused
      // and restarted would otherwise never take another breakdown. A stretch
      // resumed after a transient error can keep the counter running instead,
      // reporting the whole session's minutes and totals.
      const stretchMatch = matches(elapsed);
      const sessionMatch = matches(sessionSeconds);
      if (!stretchMatch && !sessionMatch) return;
      // A first stretch shorter than the match tolerance leaves both readings
      // inside it; the nearer one is the counter the message speaks for.
      const continuing =
        sessionMatch &&
        (!stretchMatch || Math.abs(counted - sessionSeconds) < Math.abs(counted - elapsed));
      // Within one stretch the counter only grows, so a message behind what this
      // stretch has already reported is an older one, not a new reading.
      if (open.stretchMinutes > 0 && counted < open.stretchMinutes * 60 - 60) return;
      const soFar = addTotals(open.finished, open.stretch);
      // A counter that runs on reports the whole session, so it is a later
      // reading than what is counted: an equal or lower one is a re-send, or
      // sent before the total next ticks up, when its power is still news.
      if (continuing && totals.energyKwh <= soFar.energyKwh) {
        if (at >= open.chargingSince)
          this.observe(vehicleId, 'parallax', at, this.liveRates(vehicleId, b));
        return;
      }

      open.hasBreakdown = true;
      if (continuing) {
        // The message holds the whole session, so it takes the place of every
        // stretch counted so far and leaves the closing message one stretch to
        // replace.
        open.finished = NO_TOTALS;
        open.stretch = {
          ...totals,
          // A message without a range says nothing about it, so the session
          // keeps the range it already had.
          rangeAddedKm: b.rangeAddedKm ?? soFar.rangeAddedKm,
        };
      } else {
        open.stretch = {
          ...totals,
          // A message without a range says nothing about it, so the stretch keeps
          // the one it had rather than banking a zero for it later.
          rangeAddedKm: b.rangeAddedKm ?? open.stretch.rangeAddedKm,
        };
      }
      open.stretchMinutes = b.chargingMinutes;
      const sum = addTotals(open.finished, open.stretch);

      // The session's totals so far: the finished stretches plus this one.
      await this.db
        .update(chargingSessions)
        .set({
          packKwh: sum.packKwh,
          thermalKwh: sum.thermalKwh,
          energyKwh: sum.energyKwh,
          ...(b.rangeAddedKm != null ? { rangeAddedKm: sum.rangeAddedKm } : {}),
          // Rivian's running total so far, so each message replaces the last;
          // a cost the owner entered stays.
          ...(b.cost
            ? {
                cost: sql`CASE WHEN ${chargingSessions.costEdited} THEN ${chargingSessions.cost} ELSE ${b.cost.amount.toFixed(2)}::numeric END`,
                currency: sql`CASE WHEN ${chargingSessions.costEdited} THEN ${chargingSessions.currency} ELSE ${b.cost.currency} END`,
              }
            : {}),
        })
        .where(eq(chargingSessions.id, open.id));
      this.observe(vehicleId, 'parallax', at, [
        ['energyKwh', sum.energyKwh],
        ...(b.rangeAddedKm != null ? [['rangeAddedKm', sum.rangeAddedKm] as const] : []),
        ...this.liveRates(vehicleId, b),
      ]);
      return;
    }

    const [last] = await this.db
      .select({
        id: chargingSessions.id,
        startedAt: chargingSessions.startedAt,
        chargingSeconds: chargingSessions.chargingSeconds,
      })
      .from(chargingSessions)
      .where(
        and(
          eq(chargingSessions.vehicleId, vehicleId),
          isNotNull(chargingSessions.endedAt),
          gte(chargingSessions.endedAt, new Date(this.now() - BREAKDOWN_MAX_AGE_MS)),
        ),
      )
      .orderBy(desc(chargingSessions.startedAt))
      .limit(1);
    if (!last || last.chargingSeconds == null) return;
    const before = await this.loadBreakdownBefore(vehicleId, last.startedAt.getTime());
    const b = ownBreakdown(sent, before, last.chargingSeconds);
    if (!breakdownMatches(b.chargingMinutes, last.chargingSeconds)) return;
    // A finished session keeps what it has (e.g. from Rivian's history): after
    // a pause this message covers only the last stretch.
    await this.db
      .update(chargingSessions)
      .set({
        packKwh: sql`COALESCE(${chargingSessions.packKwh}, ${b.packKwh})`,
        thermalKwh: sql`COALESCE(${chargingSessions.thermalKwh}, ${b.thermalKwh})`,
        energyKwh: sql`COALESCE(${chargingSessions.energyKwh}, ${b.totalKwh})`,
        rangeAddedKm: sql`COALESCE(${chargingSessions.rangeAddedKm}, ${b.rangeAddedKm})`,
      })
      .where(eq(chargingSessions.id, last.id));
  }

  /** The session a graph spanning [firstMs, lastMs] belongs to, and its time window. */
  private async graphTarget(
    vehicleId: string,
    firstMs: number,
    lastMs: number,
  ): Promise<{ id: number; from: number; to: number } | null> {
    const open = this.openSessions.get(vehicleId);
    if (open) {
      // The graph can still hold the plug-in's earlier charge, which keeps its own bars.
      const [previous] = await this.db
        .select({ endedAt: chargingSessions.endedAt })
        .from(chargingSessions)
        .where(
          and(
            eq(chargingSessions.vehicleId, vehicleId),
            lte(chargingSessions.endedAt, new Date(open.startedAt)),
          ),
        )
        .orderBy(desc(chargingSessions.endedAt))
        .limit(1);
      return {
        id: open.id,
        from: Math.max(
          open.startedAt - GRAPH_LOOKBACK_MS,
          previous?.endedAt?.getTime() ?? Number.NEGATIVE_INFINITY,
        ),
        to: this.now() + GRAPH_CLOCK_SLACK_MS,
      };
    }
    const [closed] = await this.db
      .select({
        id: chargingSessions.id,
        startedAt: chargingSessions.startedAt,
        endedAt: chargingSessions.endedAt,
      })
      .from(chargingSessions)
      .where(
        and(
          eq(chargingSessions.vehicleId, vehicleId),
          isNotNull(chargingSessions.endedAt),
          lte(chargingSessions.startedAt, new Date(lastMs + GRAPH_SLACK_MS)),
          gte(chargingSessions.endedAt, new Date(firstMs - GRAPH_SLACK_MS)),
        ),
      )
      .orderBy(desc(chargingSessions.startedAt))
      .limit(1);
    if (!closed) return null;
    return {
      id: closed.id,
      from: closed.startedAt.getTime() - GRAPH_SLACK_MS,
      to: closed.endedAt!.getTime() + GRAPH_SLACK_MS,
    };
  }

  /** Live session data pushed over the WebSocket. */
  ingest(vehicleId: string, session: LiveSessionData | null): Promise<void> {
    return this.enqueue(vehicleId, async () => {
      await this.processSession(vehicleId, session);
      const live = this.liveState(vehicleId);
      if (isActiveSession(session) && session) {
        live.setPushDetails(session);
        const now = this.now();
        const field = (r: LiveSessionData['power'], scale = 1): number | null => {
          const n = num(r?.value);
          return n == null ? null : n * scale;
        };
        const reading = (
          name: Parameters<LiveChargeState['observe']>[0],
          r: LiveSessionData['power'],
        ) => {
          const value =
            name === 'chargerState' ? (r?.value == null ? null : String(r.value)) : field(r);
          // Only what the push actually carried: absent is unknown, not 0.
          if (value == null) return;
          live.observe(name, 'push', value, r?.updatedAt ? Date.parse(r.updatedAt) : now, now);
        };
        reading('chargerState', session.vehicleChargerState);
        reading('powerKw', session.power);
        // No SoC: the push copies it from its last chart point, which can be
        // minutes behind; vehicle state and Parallax report it directly.
        reading('secondsLeft', session.timeRemaining);
        reading('energyKwh', session.totalChargedEnergy);
        reading('rangeAddedKm', session.rangeAddedThisSession);
        reading('rangeKmPerHour', session.kilometersChargedPerHour);
      } else {
        live.clearPush();
      }
      this.emitLive(vehicleId);
    });
  }

  private liveState(vehicleId: string): LiveChargeState {
    let live = this.live.get(vehicleId);
    if (!live) {
      live = new LiveChargeState();
      this.live.set(vehicleId, live);
    }
    return live;
  }

  /** Records readings from one source, then re-emits the merged session. */
  private observe(
    vehicleId: string,
    source: LiveSource,
    at: number,
    readings: readonly (readonly [
      Parameters<LiveChargeState['observe']>[0],
      number | string | null,
    ])[],
  ): void {
    const live = this.liveState(vehicleId);
    const now = this.now();
    for (const [field, value] of readings) live.observe(field, source, value, at, now);
    // After queued work, so a plug-in has opened its session first.
    void this.enqueue(vehicleId, async () => this.emitLive(vehicleId));
  }

  /**
   * The one live session for the vehicle, merged field by field from the
   * push feed, Parallax and vehicle state, so the dashboard never flips
   * between sources (Rivian's push is silent for some chargers).
   */
  private emitLive(vehicleId: string): void {
    this.sampleCurve(vehicleId);
    const open = this.openSessions.get(vehicleId);
    const session = open ? this.liveState(vehicleId).session(open.startedAt, this.now()) : null;
    // Compare without timestamps: each report re-stamps them.
    const signature = JSON.stringify(session, (_key, v: unknown) =>
      v && typeof v === 'object' && 'updatedAt' in v && 'value' in v ? v.value : v,
    );
    if (this.liveSent.get(vehicleId) === signature) return;
    this.liveSent.set(vehicleId, signature);
    this.bus.emitChargingSession(vehicleId, session);
  }

  /**
   * The session's own curve: while it charges, a sample a minute of the
   * merged live power and battery level, taken as readings arrive.
   */
  private sampleCurve(vehicleId: string): void {
    const open = this.openSessions.get(vehicleId);
    const live = this.liveState(vehicleId);
    const now = this.now();
    if (!open || !live.isCharging(now)) return;
    if (now - (this.lastSample.get(vehicleId) ?? -Infinity) < OBSERVED_SAMPLE_MS) return;
    // Live power stays on screen for a while; a sample takes only a recent one.
    const power = live.resolve('powerKw', now);
    const powerKw = power && now - power.at <= POWER_MAX_AGE_MS ? num(power.value) : null;
    const soc = num(live.resolve('soc', now)?.value);
    if (powerKw == null && soc == null) return;
    this.lastSample.set(vehicleId, now);
    const sample = {
      sessionId: open.id,
      source: 'observed' as const,
      ts: new Date(now),
      powerKw,
      soc,
    };
    void this.enqueue(vehicleId, async () => {
      await this.db.insert(chargingCurvePoints).values(sample).onConflictDoNothing();
    });
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.loadResumableSessions();
    // One wallbox refresh at startup keeps names/firmware current.
    try {
      await this.pollWallboxes();
    } catch (err) {
      this.handleError(err, 'wallbox refresh');
    }
    this.reschedule();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private reschedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.running || this.pluggedIn.size === 0) return;
    const due = Math.max(0, this.lastWallboxPollAt + WALLBOX_INTERVAL_MS - this.now());
    this.timer = setTimeout(() => void this.tick(), due);
  }

  private async tick(): Promise<void> {
    this.timer = undefined;
    try {
      await this.pollWallboxes();
    } catch (err) {
      this.handleError(err, 'wallbox refresh');
    }
    this.reschedule();
  }

  private handleError(err: unknown, what: string): void {
    if (err instanceof RivianUnauthenticatedError) {
      this.log.warn(`${what}: credentials rejected`);
      this.onAuthFailure?.();
      return;
    }
    if (err instanceof RivianRateLimitError) {
      this.log.warn(`${what} rate limited`);
      return;
    }
    this.log.warn({ err }, `${what} failed`);
  }

  private enqueue(vehicleId: string, task: () => Promise<void>): Promise<void> {
    const prev = this.chains.get(vehicleId) ?? Promise.resolve();
    const next = prev.then(task).catch((err: unknown) => {
      this.log.error({ err }, 'charging persistence error');
    });
    this.chains.set(vehicleId, next);
    return next;
  }

  /** Charging opens a session and stopping for good closes it; unplugging always does. */
  private async processPlugReading(vehicleId: string, reading: PlugReading): Promise<void> {
    // A reading without a charger state says nothing about charging.
    const known = reading.chargerState !== null;
    const holds = holdsCharge(reading.chargerState, reading.minutesLeft);
    await this.settleResumable(vehicleId, reading.plugged && (reading.charging || !known || holds));
    const open = this.openSessions.get(vehicleId);

    if (!reading.plugged) {
      if (open) {
        const unplugged = Math.min(Math.max(reading.pluggedAt, open.startedAt), this.now());
        // A paused charge ended when it last stopped, not at the unplug.
        await this.endCharge(vehicleId, open, open.pausedAt ?? unplugged, reading.soc, true);
        this.emitLive(vehicleId);
      }
      return;
    }

    if (!open) {
      // Plugged in and not charging (yet): there's no charge to record.
      if (!reading.charging) return;
      const at = Math.min(reading.chargingAt, this.now());
      const last = this.ended.get(vehicleId);
      if (last && !last.final && at - last.endedAt <= RESTART_JOIN_MS) {
        await this.rejoin(vehicleId, last.open, Math.max(at, last.endedAt), reading.soc);
        return;
      }
      this.ended.delete(vehicleId);
      await this.openSession(vehicleId, {
        startedAt: at,
        startSoc: reading.soc,
        chargingSince: at,
      });
      return;
    }

    const changes: Partial<typeof chargingSessions.$inferInsert> = {};
    if (reading.charging && open.chargingSince === null) {
      // The stretch that was banked can no longer take a closing message: the
      // car is charging again, so anything now belongs to this stretch.
      open.banked = null;
      open.pausedAt = null;
      open.chargingSince = Math.max(reading.chargingAt, open.startedAt);
      changes.chargingSince = new Date(open.chargingSince);
    } else if (!reading.charging && known) {
      const stoppedAt =
        open.chargingSince !== null
          ? Math.max(reading.chargingAt, open.chargingSince)
          : (open.pausedAt ?? Math.max(reading.chargingAt, open.startedAt));
      if (!holds) {
        await this.endCharge(
          vehicleId,
          open,
          stoppedAt,
          reading.soc,
          endsCharge(reading.chargerState),
        );
        this.emitLive(vehicleId);
        return;
      }
      if (open.chargingSince !== null) {
        this.pauseStretch(open, stoppedAt);
        changes.chargingSeconds = open.chargingSeconds;
        changes.chargingSince = null;
      }
    }
    if (reading.soc !== null) changes.endSoc = reading.soc;
    if (Object.keys(changes).length === 0) return;
    await this.db.update(chargingSessions).set(changes).where(eq(chargingSessions.id, open.id));
  }

  /**
   * Ends the stretch in progress at `at`. What it reached is the whole of it:
   * bank that, and keep it so its closing message can replace it rather than
   * be counted again.
   */
  private pauseStretch(open: OpenSession, at: number): void {
    if (open.chargingSince === null) return;
    open.chargingSeconds += stretchSeconds(open.chargingSince, at);
    open.chargingSince = null;
    open.pausedAt = at;
    open.finished = addTotals(open.finished, open.stretch);
    // Only a stretch that reported anything can have a closing message to
    // take; one that never did stays out of the way of the row's total.
    if (open.stretchMinutes > 0) {
      open.banked = { minutes: open.stretchMinutes, totals: open.stretch };
    }
    open.stretch = NO_TOTALS;
    open.stretchMinutes = 0;
  }

  /** Closes a charge, keeping it at hand for its closing message and a quick restart. */
  private async endCharge(
    vehicleId: string,
    open: OpenSession,
    endedAt: number,
    soc: number | null,
    final: boolean,
  ): Promise<void> {
    this.pauseStretch(open, endedAt);
    if (await this.closeOpen(vehicleId, open, endedAt, soc)) {
      this.ended.set(vehicleId, { open, endedAt, final });
    } else {
      this.ended.delete(vehicleId);
    }
  }

  /** Opens an ended charge again: it stopped moments ago, and not for good. */
  private async rejoin(
    vehicleId: string,
    open: OpenSession,
    at: number,
    soc: number | null,
  ): Promise<void> {
    open.chargingSince = at;
    open.pausedAt = null;
    open.banked = null;
    await this.db
      .update(chargingSessions)
      .set({ endedAt: null, chargingSince: new Date(at), ...(soc !== null ? { endSoc: soc } : {}) })
      .where(eq(chargingSessions.id, open.id));
    this.ended.delete(vehicleId);
    this.openSessions.set(vehicleId, open);
    this.log.info({ vehicleId }, 'charging session continued after a brief stop');
  }

  private async openSession(
    vehicleId: string,
    init: { startedAt: number; startSoc: number | null; chargingSince: number | null },
    live?: LiveSessionData,
  ): Promise<OpenSession> {
    const loc = this.latestLocation.get(vehicleId);
    const wallbox = await this.wallboxAt(loc);
    const isRivianCharger = live?.isRivianCharger ?? null;
    const [row] = await this.db
      .insert(chargingSessions)
      .values({
        vehicleId,
        startedAt: new Date(init.startedAt),
        chargerId: live?.chargerId ?? null,
        chargerType: wallbox
          ? 'wallbox'
          : isRivianCharger == null
            ? null
            : isRivianCharger
              ? 'rivian_charger'
              : 'other',
        wallboxId: wallbox?.wallboxId ?? null,
        isRivianCharger,
        startSoc: init.startSoc,
        endSoc: init.startSoc,
        chargingSeconds: 0,
        chargingSince: init.chargingSince != null ? new Date(init.chargingSince) : null,
        currency: live?.currentCurrency ?? null,
        lat: loc?.lat,
        lon: loc?.lon,
      })
      .returning({ id: chargingSessions.id });
    const open: OpenSession = {
      id: row!.id,
      startedAt: init.startedAt,
      powerSum: 0,
      powerCount: 0,
      maxPowerKw: 0,
      chargingSeconds: 0,
      chargingSince: init.chargingSince,
      pausedAt: null,
      finished: NO_TOTALS,
      stretch: NO_TOTALS,
      stretchMinutes: 0,
      banked: null,
      before: await this.loadBreakdownBefore(vehicleId, init.startedAt),
      hasBreakdown: false,
    };
    this.openSessions.set(vehicleId, open);
    this.liveState(vehicleId).forgetSessionReadings(init.startedAt);
    this.log.info({ vehicleId }, 'charging session started');
    this.onSessionStarted?.(vehicleId);
    return open;
  }

  /** Closes a session; false when it was discarded, having charged nothing. */
  private async closeOpen(
    vehicleId: string,
    open: OpenSession,
    endedAt: number,
    soc: number | null,
  ): Promise<boolean> {
    if (open.chargingSince !== null) {
      open.chargingSeconds += stretchSeconds(open.chargingSince, endedAt);
      open.chargingSince = null;
    }
    await this.db
      .update(chargingSessions)
      .set({
        endedAt: new Date(endedAt),
        chargingSeconds: open.chargingSeconds,
        chargingSince: null,
        ...(soc !== null ? { endSoc: soc } : {}),
        // Rivian doesn't always graph a charge; the app's own samples have its power.
        avgPowerKw: sql`COALESCE(${chargingSessions.avgPowerKw}, (SELECT AVG(power_kw) FROM charging_curve_points WHERE session_id = ${open.id} AND source = 'observed' AND power_kw > 0))`,
        maxPowerKw: sql`COALESCE(${chargingSessions.maxPowerKw}, (SELECT MAX(power_kw) FROM charging_curve_points WHERE session_id = ${open.id} AND source = 'observed'))`,
      })
      .where(eq(chargingSessions.id, open.id));
    this.openSessions.delete(vehicleId);
    this.liveState(vehicleId).forgetSessionReadings(endedAt);
    // A finished charge has no forecast.
    await this.replaceForecast(open.id, []);
    const discarded = await this.discardIfEmpty(open.id);
    if (discarded) {
      this.log.info({ vehicleId }, 'charging session discarded: nothing was charged');
    } else {
      this.log.info({ vehicleId }, 'charging session ended');
    }
    this.onSessionEnded?.(vehicleId);
    return !discarded;
  }

  /** Push feed: adds power, energy, cost and curve to the charge's session. */
  private async processSession(vehicleId: string, session: LiveSessionData | null): Promise<void> {
    const active = isActiveSession(session);
    // Without plug state, the push feed is all we have to bound a session.
    if (!this.plugKnown.has(vehicleId)) await this.settleResumable(vehicleId, active);
    let open = this.openSessions.get(vehicleId);

    if (!active || !session) {
      if (open && !this.plugKnown.has(vehicleId)) {
        await this.closeOpen(vehicleId, open, this.now(), null);
      }
      return;
    }

    if (!open) {
      const now = this.now();
      const plugKnown = this.plugKnown.has(vehicleId);
      // Vehicle state opens a charge when it's known; the push feed then only
      // when it says energy is flowing. Its start time is the plug-in's, which
      // can be an earlier charge's.
      if (plugKnown && !isChargingState(String(session.vehicleChargerState?.value ?? ''))) return;
      const start = session.startTime ? Date.parse(session.startTime) : Number.NaN;
      const startedAt = !plugKnown && Number.isFinite(start) && start <= now ? start : now;
      this.ended.delete(vehicleId);
      open = await this.openSession(
        vehicleId,
        { startedAt, startSoc: num(session.soc?.value), chargingSince: now },
        session,
      );
    }

    const power = num(session.power?.value);
    if (power != null) {
      open.powerSum += power;
      open.powerCount += 1;
      open.maxPowerKw = Math.max(open.maxPowerKw, power);
    }
    const soc = num(session.soc?.value);
    await this.db
      .update(chargingSessions)
      .set({
        ...(soc != null ? { endSoc: soc } : {}),
        // Breakdowns add up every stretch, so once one has reported the feed's
        // totals would undo that. Before then, keep what we have when it has none.
        ...(!open.hasBreakdown && num(session.totalChargedEnergy?.value) != null
          ? { energyKwh: num(session.totalChargedEnergy?.value) }
          : {}),
        ...(!open.hasBreakdown && num(session.rangeAddedThisSession?.value) != null
          ? { rangeAddedKm: num(session.rangeAddedThisSession?.value) }
          : {}),
        // Only when the push feed reported power, so Parallax figures stand.
        ...(open.powerCount
          ? { avgPowerKw: open.powerSum / open.powerCount, maxPowerKw: open.maxPowerKw }
          : {}),
        ...(session.isRivianCharger != null ? { isRivianCharger: session.isRivianCharger } : {}),
        ...(session.chargerId ? { chargerId: session.chargerId } : {}),
        ...(session.currentPrice != null
          ? {
              cost: sql`CASE WHEN ${chargingSessions.costEdited} THEN ${chargingSessions.cost} ELSE ${String(session.currentPrice)}::numeric END`,
            }
          : {}),
        rawFinal: session,
      })
      .where(eq(chargingSessions.id, open.id));
    await this.recordCurve(vehicleId, open.id, session);
  }

  /**
   * Stores curve samples, each series under its own source: the
   * subscription's chart points, and the current reading. The reading's SoC
   * is the vehicle's own, when recent: the push copies its SoC from its last
   * chart point, and pairing that with fresh power put stale SoC on the curve.
   */
  private async recordCurve(
    vehicleId: string,
    sessionId: number,
    session: LiveSessionData,
  ): Promise<void> {
    const rows: (typeof chargingCurvePoints.$inferInsert)[] = [];
    for (const s of session.chart ?? []) {
      const ts = Date.parse(s.ts);
      if (Number.isNaN(ts) || (s.powerKw == null && s.soc == null)) continue;
      rows.push({
        sessionId,
        source: 'push_chart',
        ts: new Date(ts),
        powerKw: s.powerKw,
        soc: s.soc,
      });
    }
    const power = num(session.power?.value);
    const at = Date.parse(session.power?.updatedAt ?? '');
    if (power != null) {
      const now = this.now();
      const ts = Number.isNaN(at) ? now : Math.min(at, now);
      const soc = this.liveState(vehicleId).resolve<number | null>('soc', now);
      rows.push({
        sessionId,
        source: 'push_live',
        ts: new Date(ts),
        powerKw: power,
        soc:
          soc && soc.source !== 'push' && Math.abs(ts - soc.at) <= LIVE_SOC_MAX_GAP_MS
            ? soc.value
            : null,
      });
    }
    if (rows.length === 0) return;
    await this.db.insert(chargingCurvePoints).values(rows).onConflictDoNothing();
  }

  /** The registered wallbox the vehicle is parked at, if any. */
  private async wallboxAt(
    loc: { lat: number; lon: number } | undefined,
  ): Promise<{ wallboxId: string } | null> {
    if (!loc) return null;
    const boxes = await this.db
      .select({ wallboxId: wallboxes.wallboxId, lat: wallboxes.latitude, lon: wallboxes.longitude })
      .from(wallboxes);
    const spots = boxes
      .filter((b) => b.lat != null && b.lon != null)
      .map((b) => ({ wallboxId: b.wallboxId, lat: b.lat!, lon: b.lon! }));
    return nearbySpot(loc.lat, loc.lon, spots);
  }

  private async pollWallboxes(): Promise<void> {
    this.lastWallboxPollAt = this.now();
    const boxes = await this.api.getRegisteredWallboxes();
    this.onAuthOk?.();
    for (const box of boxes) {
      await this.db
        .insert(wallboxes)
        .values({
          wallboxId: box.wallboxId,
          name: box.name,
          model: box.model,
          serialNumber: box.serialNumber,
          softwareVersion: box.softwareVersion,
          maxAmps: box.maxAmps,
          maxVoltage: box.maxVoltage,
          maxPower: box.maxPower,
          latitude: box.latitude,
          longitude: box.longitude,
          linked: box.linked,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: wallboxes.wallboxId,
          set: {
            name: box.name,
            softwareVersion: box.softwareVersion,
            linked: box.linked,
            updatedAt: new Date(),
          },
        });

      const signature = `${box.chargingStatus}|${box.power}|${box.currentVoltage}|${box.currentAmps}`;
      if (this.lastWallboxReading.get(box.wallboxId) === signature) continue;
      this.lastWallboxReading.set(box.wallboxId, signature);
      await this.db.insert(wallboxReadings).values({
        wallboxId: box.wallboxId,
        ts: new Date(),
        chargingStatus: box.chargingStatus,
        power: box.power,
        currentVoltage: box.currentVoltage,
        currentAmps: box.currentAmps,
      });
    }
  }

  /**
   * Sessions the previous run left open. They aren't closed blindly: a
   * restart mid-charge would split one plug-in in two. Each waits for the
   * plug state: still plugged in continues it, unplugged closes it.
   */
  private async loadResumableSessions(): Promise<void> {
    const rows = await this.db
      .select({
        id: chargingSessions.id,
        vehicleId: chargingSessions.vehicleId,
        startedAt: chargingSessions.startedAt,
        chargingSeconds: chargingSessions.chargingSeconds,
        chargingSince: chargingSessions.chargingSince,
        energyKwh: chargingSessions.energyKwh,
        packKwh: chargingSessions.packKwh,
        thermalKwh: chargingSessions.thermalKwh,
        rangeAddedKm: chargingSessions.rangeAddedKm,
        lastSampleAt: sql<
          string | null
        >`(SELECT MAX(ts) FROM charging_curve_points p WHERE p.session_id = ${chargingSessions.id} AND p.source <> 'forecast')`,
      })
      .from(chargingSessions)
      .where(isNull(chargingSessions.endedAt))
      .orderBy(chargingSessions.startedAt);
    for (const row of rows) {
      const candidate: ResumableSession = {
        id: row.id,
        startedAt: row.startedAt,
        lastSampleAt: row.lastSampleAt ? new Date(row.lastSampleAt) : null,
        chargingSeconds: row.chargingSeconds,
        chargingSince: row.chargingSince,
        reported: {
          energyKwh: row.energyKwh,
          packKwh: row.packKwh,
          thermalKwh: row.thermalKwh,
          rangeAddedKm: row.rangeAddedKm,
        },
      };
      const previous = this.resumable.get(row.vehicleId);
      if (previous) await this.closeSession(previous); // only the newest can still be running
      if (this.vehicles.has(row.vehicleId)) {
        this.resumable.set(row.vehicleId, candidate);
      } else {
        await this.closeSession(candidate);
      }
    }
  }

  /**
   * Continue the leftover session if the vehicle is still plugged in (or,
   * without plug state, still charging); otherwise close it.
   */
  private async settleResumable(vehicleId: string, stillGoing: boolean): Promise<void> {
    const leftover = this.resumable.get(vehicleId);
    if (!leftover) return;
    this.resumable.delete(vehicleId);
    if (!stillGoing || this.openSessions.has(vehicleId)) {
      await this.closeSession(leftover);
      return;
    }
    const [stats] = await this.db
      .select({
        avg: sql<number | null>`AVG(power_kw)::float8`,
        max: sql<number | null>`MAX(power_kw)::float8`,
        count: sql<number>`COUNT(power_kw)::int`,
      })
      .from(chargingCurvePoints)
      .where(
        and(
          eq(chargingCurvePoints.sessionId, leftover.id),
          // Observed samples repeat the live readings already stored.
          notInArray(chargingCurvePoints.source, ['forecast', 'observed']),
        ),
      );
    const count = stats?.count ?? 0;
    const startedAt = leftover.startedAt.getTime();
    const since = leftover.chargingSince?.getTime() ?? null;
    const reported: StretchTotals = {
      energyKwh: leftover.reported.energyKwh ?? 0,
      packKwh: leftover.reported.packKwh ?? 0,
      thermalKwh: leftover.reported.thermalKwh ?? 0,
      rangeAddedKm: leftover.reported.rangeAddedKm ?? 0,
    };
    // The row holds the sum, not how it splits into stretches. The last
    // breakdown received says what the newest stretch had when the row was
    // written, so the rest of the row is the stretches before it.
    const latest = await latestParallax(this.db, vehicleId, chargeBreakdown);
    const before = await this.loadBreakdownBefore(vehicleId, startedAt);
    // Rivian re-sends the previous session's breakdown on subscribe: a stretch
    // can't have counted more minutes than the session had charged by then.
    const storedAt = latest?.at.getTime() ?? 0;
    const chargedBy =
      (leftover.chargingSeconds ?? 0) + (since !== null ? Math.max(0, storedAt - since) / 1000 : 0);
    const stored =
      latest &&
      ownBreakdown(
        latest.value,
        before,
        chargedBy,
        since !== null ? (storedAt - since) / 1000 : chargedBy,
      );
    const last =
      stored &&
      storedAt >= startedAt &&
      stored.chargingMinutes * 60 <= chargedBy + BREAKDOWN_MATCH_MIN_S
        ? stored
        : null;
    const running =
      last &&
      since !== null &&
      storedAt >= since &&
      breakdownMatches(last.chargingMinutes, (storedAt - since) / 1000)
        ? last
        : null;
    this.openSessions.set(vehicleId, {
      id: leftover.id,
      startedAt,
      powerSum: (stats?.avg ?? 0) * count,
      powerCount: count,
      maxPowerKw: stats?.max ?? 0,
      chargingSeconds: leftover.chargingSeconds ?? 0,
      chargingSince: since,
      // Paused when the process stopped: it last charged at its last sample.
      pausedAt: since === null ? (leftover.lastSampleAt?.getTime() ?? startedAt) : null,
      finished: running ? subtractTotals(reported, totalsOf(running)) : reported,
      stretch: running ? totalsOf(running) : NO_TOTALS,
      stretchMinutes: running?.chargingMinutes ?? 0,
      // Paused, the last breakdown was the newest stretch's, so its closing
      // message can still replace it.
      banked:
        last && since === null ? { minutes: last.chargingMinutes, totals: totalsOf(last) } : null,
      before,
      hasBreakdown: last !== null,
    });
    this.log.info({ vehicleId }, 'charging session resumed');
  }

  private async closeSession(session: ResumableSession): Promise<void> {
    const endedAt = closeTime(session);
    const since = session.chargingSince;
    await this.db
      .update(chargingSessions)
      .set({
        endedAt,
        chargingSince: null,
        ...(since
          ? {
              chargingSeconds:
                (session.chargingSeconds ?? 0) + stretchSeconds(since.getTime(), endedAt.getTime()),
            }
          : {}),
      })
      .where(eq(chargingSessions.id, session.id));
    await this.discardIfEmpty(session.id);
  }

  /**
   * Deletes a closed session that never charged: plugged in and out, or a
   * scheduled charge that never started. It has no charging time, no energy
   * from either feed, no power on its curve, and nothing from Rivian's
   * history or the owner. Its curve points go with it.
   */
  private async discardIfEmpty(id: number): Promise<boolean> {
    const deleted = await this.db
      .delete(chargingSessions)
      .where(
        and(
          eq(chargingSessions.id, id),
          sql`COALESCE(${chargingSessions.chargingSeconds}, 0) = 0`,
          sql`COALESCE(${chargingSessions.energyKwh}, 0) = 0`,
          sql`COALESCE(${chargingSessions.packKwh}, 0) = 0`,
          isNull(chargingSessions.rivianTransactionId),
          eq(chargingSessions.costEdited, false),
          sql`NOT EXISTS (SELECT 1 FROM charging_curve_points p WHERE p.session_id = ${chargingSessions.id} AND p.power_kw > 0)`,
        ),
      )
      .returning({ vehicleId: chargingSessions.vehicleId });
    const vehicleId = deleted[0]?.vehicleId;
    if (vehicleId == null) return false;
    await this.db
      .delete(tripActivities)
      .where(
        and(
          eq(tripActivities.vehicleId, vehicleId),
          eq(tripActivities.kind, 'charge'),
          eq(tripActivities.activityId, id),
        ),
      );
    return true;
  }
}

/** Whole seconds from `since` to `until`, never negative. */
function stretchSeconds(since: number, until: number): number {
  return Math.max(0, Math.round((until - since) / 1000));
}

const ACTIVE_CHARGER_STATES = new Set([
  'charging_active',
  'charging_connecting',
  'charging_ready',
  'charging',
]);

export function isActiveSession(session: LiveSessionData | null): boolean {
  if (!session) return false;
  const state = session.vehicleChargerState?.value;
  if (typeof state === 'string') {
    return ACTIVE_CHARGER_STATES.has(state.toLowerCase());
  }
  return session.startTime != null;
}

interface GraphPoint {
  ts: Date;
  powerKw: number | null;
  soc: number | null;
}

/**
 * A graph's bars as curve points, one at each bar boundary. A bar's power
 * is its average over the bar, so it's put at the bar's start; its SoC is
 * the battery level at its end (a running bar's is the level now), so a
 * point carries the previous bar's. The closing point, at the last bar's
 * end (or `sentAt` while it runs), carries that bar's SoC, and its power so
 * the curve reaches it; it's returned as `last` too, as it repeats a bar.
 *
 * Rivian can leave a second, powerless series in the graph while it charges
 * (bars on another grid, still at the level charging started from). Those
 * overlap the charging bars and would hand each one their stale level, so
 * a powerless bar that overlaps a powered one is left out.
 */
export function graphPoints(
  all: readonly ChargingGraphBar[],
  sentAt: number,
): { points: GraphPoint[]; last: GraphPoint | null } {
  const end = (b: ChargingGraphBar) => b.endMs ?? b.startMs;
  const powered = all.filter((b) => b.powerKw != null);
  const bars = all.filter(
    (b) => b.powerKw != null || !powered.some((p) => p.startMs < end(b) && b.startMs < end(p)),
  );
  const points: GraphPoint[] = [];
  bars.forEach((bar, i) => {
    const soc = bars[i - 1]?.soc ?? null;
    if (bar.powerKw != null || soc != null)
      points.push({ ts: new Date(bar.startMs), powerKw: bar.powerKw, soc });
  });
  const bar = bars.at(-1);
  if (!bar || (bar.soc == null && bar.powerKw == null)) return { points, last: null };
  const endMs = bar.endMs != null && bar.endMs <= sentAt ? bar.endMs : sentAt;
  if (endMs < bar.startMs) return { points, last: null };
  // Sent as the bar starts: its level is the level then, on its own point.
  if (endMs === bar.startMs) {
    const start = points.at(-1);
    if (start?.ts.getTime() === endMs) start.soc = bar.soc;
    else points.push({ ts: new Date(endMs), powerKw: bar.powerKw, soc: bar.soc });
    return { points, last: null };
  }
  const last = { ts: new Date(endMs), powerKw: bar.powerKw, soc: bar.soc };
  points.push(last);
  return { points, last };
}

/**
 * When a charging graph was sent: Rivian's message time, or now when it's
 * missing, in the future, or before the graph's own first bar (implausible).
 */
function graphSentAt(timestamp: number | null, firstBarMs: number, now: number): number {
  const sent = parallaxTime(timestamp);
  if (sent == null || sent > now || sent < firstBarMs) return now;
  return sent;
}

/** Rivian's Parallax message time (seconds or milliseconds), if given. */
function parallaxTime(timestamp: number | null): number | null {
  if (!timestamp) return null;
  return timestamp < 1e12 ? timestamp * 1000 : timestamp;
}

function num(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
