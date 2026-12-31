import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import {
  useChargingPages,
  useDrivePages,
  useInsights,
  useUnits,
} from '../../api/hooks';
import { PageHeader } from '../../components/PageHeader';
import { LoadOlder } from '../../components/LoadOlder';
import { ParkedEnergyPanel } from '../../components/ParkedEnergyPanel';
import { Panel } from '../../components/Panel';
import { overallEfficiency } from '../history/efficiency';
import { CurveChart } from '../charging/CurveChart';
import { chargeStart, notStarted } from '../charging/sessions';

function recordedDate(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function Metric(props: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-(--text-muted)">{props.label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums tracking-tight">
        {props.value}
      </p>
      {props.detail && (
        <p className="mt-1 text-xs text-(--text-muted)">{props.detail}</p>
      )}
    </div>
  );
}

export function InsightsPage(props: { vehicleId: string }) {
  const units = useUnits();

  // These are the newest pages, not a complete lifetime history.
  const drives = useDrivePages(props.vehicleId);
  const charging = useChargingPages(props.vehicleId);
  const { data: vehicleInsights } = useInsights(props.vehicleId);

  const driveRecords = (drives.items ?? []).filter(
    (drive) =>
      drive.endedAt != null &&
      drive.distanceKm != null &&
      drive.distanceKm >= 1 &&
      drive.energyKwh != null &&
      drive.energyKwh > 0,
  );

  const driveTotals = overallEfficiency(driveRecords);
  const efficiency = units.formatEfficiency(driveTotals.km, driveTotals.kwh);

  const elevationDrives = driveRecords.filter(
    (drive) => drive.elevationGainM != null,
  );
  const totalElevationGainM = elevationDrives.reduce(
    (total, drive) => total + drive.elevationGainM!,
    0,
  );

  const peakSpeedKmh = driveRecords.reduce<number | null>(
    (peak, drive) =>
      drive.maxSpeedKmh == null
        ? peak
        : Math.max(peak ?? 0, drive.maxSpeedKmh),
    null,
  );

  const sessions = charging.items ?? [];
  const session = sessions[0];

  const curveQuery = useQuery({
    queryKey: ['chargingCurve', props.vehicleId, session?.id],
    queryFn: () => api.chargingCurve(props.vehicleId, session!.id),
    enabled: session != null,
    refetchInterval: session && !session.endedAt ? 30_000 : false,
  });

  const socChange =
    session?.startSoc != null && session.endSoc != null
      ? `${session.endSoc - session.startSoc > 0 ? '+' : ''}${Math.round(session.endSoc - session.startSoc)} percentage points`
      : null;

  return (
    <>
      <PageHeader title="Insights" />

      <div className="mb-6 rounded-xl border border-(--hairline) bg-(--surface-1) px-4 py-3">
        <p className="text-sm font-medium">Beta feature · Experimental results</p>
        <p className="mt-1 text-sm text-(--text-secondary)">
          These insights are informational and are still being validated against
          vehicle telemetry. Results may change as more driving, charging, and
          parked-energy data becomes available. Missing telemetry and estimated
          readings can affect the results.
        </p>
      </div>

      <div className="space-y-6">
        <Panel
          title="Driving insights"
          action={
            <Link
              to="/drives"
              className="text-sm text-(--accent) hover:underline"
            >
              View drives →
            </Link>
          }
        >
          {drives.isPending ? (
            <p className="py-5 text-sm text-(--text-muted)">Loading drive data…</p>
          ) : driveRecords.length === 0 ? (
            <p className="py-5 text-sm text-(--text-muted)">
              No completed drives with usable distance and energy readings yet.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-5 sm:grid-cols-3">
                <Metric
                  label="Average efficiency"
                  value={efficiency ?? '—'}
                  detail="Across eligible recorded drives"
                />
                <Metric
                  label="Drives analyzed"
                  value={String(driveTotals.drives)}
                  detail="Loaded recent records"
                />
                <Metric
                  label="Distance"
                  value={units.formatDistance(driveTotals.km)}
                  detail="Across analyzed drives"
                />
                <Metric
                  label="Energy used"
                  value={`${driveTotals.kwh.toFixed(1)} kWh`}
                  detail="Reported drive energy"
                />
                <Metric
                  label="Elevation gained"
                  value={units.formatElevation(totalElevationGainM)}
                  detail={`${elevationDrives.length} of ${driveRecords.length} drives`}
                />
                <Metric
                  label="Peak speed"
                  value={units.formatSpeed(peakSpeedKmh)}
                  detail="Highest recorded drive speed"
                />
              </div>
              <p className="mt-4 border-t border-(--hairline) pt-3 text-xs text-(--text-muted)">
                Only completed drives with at least 1 km and a positive reported
                energy value are included. This is a recent sample, not lifetime
                performance.
              </p>
            </>
          )}
          {drives.hasOlder && (
            <LoadOlder
              label="Show older drives"
              loading={drives.loadingOlder}
              onLoad={drives.loadOlder}
            />
          )}
        </Panel>

        <Panel
          title="Charging intelligence"
          action={
            <Link
              to="/charging"
              className="text-sm text-(--accent) hover:underline"
            >
              View charging →
            </Link>
          }
        >
          {charging.isPending ? (
            <p className="py-5 text-sm text-(--text-muted)">
              Loading charging data…
            </p>
          ) : !session ? (
            <p className="py-5 text-sm text-(--text-muted)">
              No charging sessions recorded yet.
            </p>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="text-sm font-medium">{recordedDate(chargeStart(session))}</p>
                <p className="mt-1 text-xs text-(--text-muted)">
                  Latest recorded charging session
                </p>
              </div>

              <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
                <Metric
                  label="Energy"
                  value={
                    session.energyKwh != null
                      ? `${session.energyKwh.toFixed(1)} kWh`
                      : session.estimatedEnergyKwh != null
                        ? `${session.estimatedEnergyKwh.toFixed(1)} kWh`
                        : '—'
                  }
                  detail={
                    session.energyKwh != null
                      ? 'Reported'
                      : session.estimatedEnergyKwh != null
                        ? 'Estimated'
                        : 'Not available'
                  }
                />
                <Metric
                  label="Battery change"
                  value={socChange ?? '—'}
                  detail="Start to end state of charge"
                />
                <Metric
                  label="Average power"
                  value={
                    session.avgPowerKw != null
                      ? `${session.avgPowerKw.toFixed(1)} kW`
                      : '—'
                  }
                />
                <Metric
                  label="Peak power"
                  value={
                    session.maxPowerKw != null
                      ? `${session.maxPowerKw.toFixed(1)} kW`
                      : '—'
                  }
                />
              </div>

              <div className="border-t border-(--hairline) pt-4">
                <p className="mb-3 text-sm font-medium">Charging curve</p>
                {curveQuery.isError ? (
                  <p className="py-5 text-sm text-(--text-muted)">
                    The charging curve could not be loaded.
                  </p>
                ) : (
                  <CurveChart
                    curve={curveQuery.data}
                    loading={curveQuery.isPending}
                    limit={session.socLimit}
                    notStarted={notStarted(session)}
                  />
                )}
              </div>
              <p className="text-xs text-(--text-muted)">
                Curve projections and estimates are distinguished from recorded
                readings. Energy is identified as estimated when reported session
                energy is unavailable.
              </p>
            </div>
          )}
          {charging.hasOlder && (
            <LoadOlder
              label="Show older charging sessions"
              loading={charging.loadingOlder}
              onLoad={charging.loadOlder}
            />
          )}
        </Panel>

        <Panel
          title="Parked energy"
          action={
            <Link
              to="/history"
              className="text-sm text-(--accent) hover:underline"
            >
              View history →
            </Link>
          }
        >
          <ParkedEnergyPanel
            insights={vehicleInsights}
            vehicleId={props.vehicleId}
          />
          <p className="mt-4 border-t border-(--hairline) pt-3 text-xs text-(--text-muted)">
            Parked-energy windows can overlap and should not be added together.
            Breakdown categories depend on the telemetry source; unavailable
            categories are not treated as zero.
          </p>
        </Panel>
      </div>
    </>
  );
}
