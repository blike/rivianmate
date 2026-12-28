import type { BatteryHealthDto, VehicleInsightsDto } from '@server/api-types';
import { isTeslaMateVehicle } from '@server/teslamate/ids';
import { useMemo, type ReactNode } from 'react';
import { ContentFrame, LoadingScope, Skeleton, useLoading } from '../../components/LoadingState';
import { Panel, PanelSection } from '../../components/Panel';
import { ParkedEnergyPanel } from '../../components/ParkedEnergyPanel';
import { TrendChart } from '../../components/TrendChart';
import type { PowerOutputVerdict } from '../../lib/vehicleStatus';
import { longDateTime, shortDate } from '../../lib/format';
import { fmt } from '../../lib/state';
import { capacityTrend, capacityOfRated } from './health';
import { PackDetails } from './PackDetails';

export function BatteryPanel(props: {
  battery: BatteryHealthDto | undefined;
  insights: VehicleInsightsDto | undefined;
  batteryPending: boolean;
  insightsPending: boolean;
  /** Whose nights of parked energy the panel's week draws. */
  vehicleId: string;
  /** Left out when undefined: legacy doesn't report it for this vehicle. */
  cellType?: string | null;
  /** Left out when undefined: the vehicle doesn't send it. Null while the pack isn't reporting. */
  powerOutput?: PowerOutputVerdict | null;
}) {
  const reported = props.battery?.reported;
  const latest = props.battery?.latest;
  const rated = props.battery?.ratedCapacity?.kwh ?? null;
  const trend = capacityTrend([...(reported ?? []), ...(latest ? [latest] : [])]);
  const ofRated = capacityOfRated(trend?.latestKwh, rated);
  const chartData = useMemo(
    () => (reported ?? []).map((r) => ({ ts: Date.parse(r.at), kwh: r.kwh, rated })),
    [reported, rated],
  );
  const teslamate = isTeslaMateVehicle(props.vehicleId);
  const chargeEstimates = props.battery?.chargeEstimates ?? [];
  const estimateValues = chargeEstimates.map((r) => r.estimatedKwh).sort((a, b) => a - b);
  const middle = Math.floor(estimateValues.length / 2);
  const estimatedCapacity =
    estimateValues.length === 0
      ? null
      : estimateValues.length % 2
        ? estimateValues[middle]!
        : (estimateValues[middle - 1]! + estimateValues[middle]!) / 2;
  const estimateSpread =
    estimateValues.length > 1
      ? { low: estimateValues[0]!, high: estimateValues.at(-1)! }
      : null;

  return (
    <Panel title="Battery">
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <LoadingScope loading={props.batteryPending}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
              <BigStat
                label="Usable capacity"
                value={trend ? fmt(trend.latestKwh, 1) : '—'}
                unit="kWh"
              />
              <div className="pb-1 text-sm text-(--text-secondary)">
                <CapacityChange changeKwh={trend?.changeKwh ?? null} since={trend?.since ?? null} />
              </div>
            </div>
            <div className="mt-4">
              <ContentFrame
                height={180}
                loading={props.batteryPending}
                empty={chartData.length === 0}
                emptyText="No capacity readings recorded yet."
              >
                <TrendChart
                  data={chartData}
                  xKey="ts"
                  height={180}
                  xFormatter={shortDate}
                  tooltipLabel={longDateTime}
                  series={[
                    {
                      key: 'kwh',
                      label: 'Usable capacity',
                      color: 'var(--series-2)',
                      mark: 'area',
                      dots: chartData.length < 20,
                      unit: 'kWh',
                      digits: 1,
                    },
                    ...(rated != null && chartData.length > 1
                      ? [
                          {
                            key: 'rated',
                            label: 'Rated',
                            color: 'var(--text-muted)',
                            mark: 'line' as const,
                            dashed: true,
                            unit: 'kWh',
                            digits: 1,
                          },
                        ]
                      : []),
                  ]}
                />
              </ContentFrame>
            </div>
          </div>
        </LoadingScope>

        <div className="min-w-0 space-y-5">
          <LoadingScope loading={props.batteryPending}>
            <div>
              <BigStat
                label="Capacity vs rated"
                value={ofRated != null ? fmt(ofRated, 1) : '—'}
                unit={ofRated != null ? '%' : ''}
              />
              <CapacityBar pct={ofRated} />
              <p className="mt-2 text-sm text-(--text-secondary)">
                {rated != null
                  ? `Rated ${fmt(rated, 1)} kWh`
                  : 'No rated capacity is available for this vehicle yet.'}
              </p>
            </div>
          </LoadingScope>
          <PanelSection title="Pack" stacked>
            <LoadingScope loading={props.insightsPending}>
              <PackDetails
                insights={props.insights}
                cellType={props.cellType}
                powerOutput={props.powerOutput}
              />
            </LoadingScope>
          </PanelSection>
          <PanelSection title="Charging-based estimate" stacked>
            <div className="text-2xl font-semibold tabular-nums">
              {estimatedCapacity != null ? `${fmt(estimatedCapacity, 1)} kWh` : '—'}
            </div>
            <p className="text-xs leading-5 text-(--text-secondary)">
              {teslamate
                ? 'Not available for TeslaMate vehicles.'
                : chargeEstimates.length > 0
                  ? `Median of ${chargeEstimates.length} completed charges with at least 20% SoC gain.`
                  : 'Appears after qualifying Rivian charging sessions are recorded.'}
            </p>
            {estimateSpread && !teslamate && (
              <p className="text-xs leading-5 text-(--text-secondary)">
                Session estimates ranged from {fmt(estimateSpread.low, 1)} to{' '}
                {fmt(estimateSpread.high, 1)} kWh.
              </p>
            )}
            {!teslamate && (
              <p className="text-xs leading-5 text-(--text-muted)">
                Estimated from Rivian-reported energy stored in the pack divided by SoC gained.
                Thermal energy is excluded. This is a cross-check, not a direct battery-health
                measurement; session readings and SoC rounding can affect it.
              </p>
            )}
          </PanelSection>
        </div>
      </div>

      {/* Short and wide: both windows side by side under the capacity readings. */}
      <PanelSection title="Used while parked">
        <LoadingScope loading={props.insightsPending}>
          <ParkedEnergyPanel insights={props.insights} vehicleId={props.vehicleId} columns />
        </LoadingScope>
      </PanelSection>
    </Panel>
  );
}

/** Capacity against rated, as a filled track. */
function CapacityBar(props: { pct: number | null }) {
  const loading = useLoading();
  const filled = props.pct != null ? Math.min(100, props.pct) : 0;
  return (
    <div
      className="mt-3 h-1.5 overflow-hidden rounded-full bg-(--surface-2)"
      role="meter"
      aria-label="Capacity against rated"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={loading || props.pct == null ? undefined : Math.round(filled)}
    >
      {!loading && props.pct != null && (
        <div className="h-full rounded-full bg-(--series-2)" style={{ width: `${filled}%` }} />
      )}
    </div>
  );
}

function BigStat(props: { label: string; value: ReactNode; unit: string }) {
  const loading = useLoading();
  return (
    <div>
      <div className="text-xs text-(--text-muted)">{props.label}</div>
      <div className="mt-0.5 text-3xl font-semibold tabular-nums tracking-tight">
        {loading ? <Skeleton className="w-[4em]" /> : props.value}
        {props.unit && (
          <span className="ml-1.5 text-base font-normal text-(--text-muted)">{props.unit}</span>
        )}
      </div>
    </div>
  );
}

function CapacityChange(props: { changeKwh: number | null; since: string | null }): ReactNode {
  const loading = useLoading();
  if (loading) return <Skeleton className="w-[10em]" />;
  if (props.changeKwh == null || !props.since)
    return <span className="text-(--text-muted)">Tracking from today</span>;
  const since = new Date(props.since).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  if (Math.abs(props.changeKwh) < 0.5) return <>Steady since {since}</>;
  return (
    <>
      <span className="tabular-nums">
        {props.changeKwh > 0 ? '+' : '−'}
        {fmt(Math.abs(props.changeKwh), 1)} kWh
      </span>{' '}
      since {since}
    </>
  );
}
