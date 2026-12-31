import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { type AskSourceDto, api } from '../../api/client';
import { useDrive } from '../../api/hooks';
import { FROM_ASK } from '../../components/BackToAsk';
import { CurveChart } from '../../components/CurveChart';
import { SkeletonBlock } from '../../components/LoadingState';
import { Segmented } from '../../components/Segmented';
import { TrendChart } from '../../components/TrendChart';
import { VehicleMap } from '../../components/VehicleMap';
import { linkTo } from '../../lib/goToDate';
import { fmt } from '../../lib/state';
import { type Figure, type RecordRow, type View, type Visual, visualsFor } from './visuals';

const COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];
/** Records shown before asking for the rest. */
const FEW = 5;

/** What an answer looked up, drawn: figures, charts, and drives and charges to open. */
export function AnswerVisuals(props: {
  /** Names the answer within the conversation, to come back to it. */
  place: string;
  vehicleId: string;
  sources: readonly AskSourceDto[];
  question: string;
}) {
  const { sources, question } = props;
  const visuals = useMemo(() => visualsFor(sources, question), [sources, question]);
  if (visuals.length === 0) return null;
  return (
    // The answer is what a screen reader hears; these are there to explore.
    <div aria-live="off" className="mt-4 space-y-3">
      {visuals.map((visual, i) => (
        <VisualCard
          key={i}
          place={`${props.place}/${i}`}
          vehicleId={props.vehicleId}
          visual={visual}
        />
      ))}
    </div>
  );
}

function VisualCard(props: { place: string; vehicleId: string; visual: Visual }) {
  const { title, detail, figures, views, records, kind, notes } = props.visual;
  const [viewId, setViewId] = useState(views[0]?.id);
  const view = views.find((v) => v.id === viewId) ?? views[0];
  return (
    <section aria-label={title} className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-3.5">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">{title}</h3>
          {detail && <p className="text-xs text-(--text-muted)">{detail}</p>}
        </div>
        {views.length > 1 && (
          <Segmented
            label="Show"
            value={view!.id}
            options={views.map(({ id, label }) => ({ value: id, label }))}
            onChange={setViewId}
          />
        )}
      </div>
      {figures.length > 0 && <Figures figures={figures} />}
      {view && (
        <div className="px-4 pt-3">
          <Chart view={view} />
        </div>
      )}
      {kind && records.length > 0 && (
        <Records place={props.place} vehicleId={props.vehicleId} kind={kind} records={records} />
      )}
      {notes.length > 0 && (
        <p className="px-4 pt-2 text-xs text-(--text-muted)">{notes.join(' ')}</p>
      )}
      <div className="h-3.5" />
    </section>
  );
}

function Figures(props: { figures: Figure[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 pt-3 sm:grid-cols-4">
      {props.figures.map(({ label, value, unit }) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-(--text-muted)">{label}</dt>
          <dd className="text-xl font-semibold tabular-nums">
            {value}
            {unit && (
              <span className="ml-1 text-xs font-normal text-(--text-secondary)">{unit}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Chart(props: { view: View }) {
  const { chart, unit, digits, label } = props.view;
  if (chart.type === 'categories') {
    return <Categories label={label} {...chart} unit={unit} digits={digits} />;
  }
  const bars = chart.mark === 'bar';
  const labelAt = (i: number) => chart.rows[i]?.label ?? '';
  return (
    <div role="img" aria-label={`${label} from ${labelAt(0)} to ${labelAt(chart.rows.length - 1)}`}>
      <TrendChart
        data={chart.rows.map((row, i) => ({ i, ...row.values }))}
        xKey="i"
        xType="category"
        xFormatter={labelAt}
        height={200}
        // A bar's length is its value, so it starts at zero.
        leftDomain={bars ? [0, 'auto'] : undefined}
        series={chart.series.map((series, i) => ({
          ...series,
          color: COLORS[i % COLORS.length]!,
          mark: chart.mark,
          unit,
          digits,
          // Few enough to tell apart; a value between two gaps has no line to show it.
          dots: !bars && chart.rows.length <= 31,
          interpolation: 'linear',
          connectNulls: true,
        }))}
      />
    </div>
  );
}

function Categories(props: {
  label: string;
  ranked: boolean;
  rows: { label: string; value: number }[];
  unit: string;
  digits: number;
}) {
  const { rows, ranked } = props;
  const [all, setAll] = useState(false);
  const most = Math.max(...rows.map((r) => r.value));
  return (
    <>
      <ul aria-label={props.label} className="space-y-2.5">
        {(all || !ranked ? rows : fewOf(rows)).map((row) => (
          <li key={row.label} className="text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 truncate" title={row.label}>
                {row.label}
              </span>
              <span className="shrink-0 tabular-nums text-(--text-secondary)">
                {fmt(row.value, props.digits)} {props.unit}
              </span>
            </div>
            <div aria-hidden className="mt-1 h-1.5 rounded-full bg-(--surface-2)">
              <div
                className="h-full rounded-full bg-(--series-1)"
                style={{ width: `${most > 0 ? Math.max(0, (row.value / most) * 100) : 0}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      {ranked && <ShowAll of={rows} all={all} onChange={setAll} />}
    </>
  );
}

/** The first few, unless only a couple more would be left out. */
const fewOf = <T,>(rows: readonly T[]) => (rows.length <= FEW + 3 ? rows : rows.slice(0, FEW));

function ShowAll(props: {
  of: readonly unknown[];
  all: boolean;
  onChange: (all: boolean) => void;
}) {
  if (fewOf(props.of).length === props.of.length) return null;
  return (
    <button
      type="button"
      aria-expanded={props.all}
      className="mt-3 cursor-pointer text-sm text-(--accent) hover:underline"
      onClick={() => props.onChange(!props.all)}
    >
      {props.all ? 'Show fewer' : `Show all ${props.of.length}`}
    </button>
  );
}

function Records(props: {
  place: string;
  vehicleId: string;
  kind: 'drive' | 'charge';
  records: RecordRow[];
}) {
  const { records } = props;
  const returned = useReturnedTo();
  const placeOf = (record: RecordRow) => `${props.place}/${record.id}`;
  // Coming back to one of the rest shows them again.
  const [all, setAll] = useState(() =>
    records.slice(fewOf(records).length).some((record) => placeOf(record) === returned),
  );
  return (
    <>
      <ul className="mt-3 divide-y divide-(--hairline) border-y border-(--hairline)">
        {(all ? records : fewOf(records)).map((record) => (
          <Record
            key={record.id}
            place={placeOf(record)}
            vehicleId={props.vehicleId}
            kind={props.kind}
            record={record}
          />
        ))}
      </ul>
      <div className="px-4">
        <ShowAll of={records} all={all} onChange={setAll} />
      </div>
    </>
  );
}

/** The record that was opened from here before coming back, if one was. */
const useReturnedTo = () => (useLocation().state as { returnTo?: string } | null)?.returnTo ?? null;

/** A drive or charge: opens to its route or charging curve, and links to its page. */
function Record(props: {
  place: string;
  vehicleId: string;
  kind: 'drive' | 'charge';
  record: RecordRow;
}) {
  const { place, vehicleId, kind, record } = props;
  const [returned] = useState(useReturnedTo() === place);
  const [open, setOpen] = useState(returned);
  const navigate = useNavigate();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!returned) return;
    // After the page has gone to its own starting place.
    const frame = requestAnimationFrame(() => row.current?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [returned]);
  return (
    <li ref={row}>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-(--surface-2)"
        onClick={() => setOpen(!open)}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm" title={record.title}>
            {record.title}
          </span>
          <span className="block text-xs tabular-nums text-(--text-muted)">{record.detail}</span>
        </span>
        <span className="shrink-0 text-sm font-medium tabular-nums">{record.value}</span>
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className={`size-4 shrink-0 text-(--text-muted) transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="px-4 pb-3.5">
          {kind === 'drive' ? (
            <Route vehicleId={vehicleId} driveId={record.id} />
          ) : (
            <Curve vehicleId={vehicleId} sessionId={record.id} />
          )}
          <Link
            to={linkTo(kind === 'drive' ? '/drives' : '/charging', record)}
            state={FROM_ASK}
            // Left on this page's own entry, so going back, by any means, finds it.
            onClick={() => void navigate('.', { replace: true, state: { returnTo: place } })}
            className="mt-3 inline-block text-sm text-(--accent) hover:underline"
          >
            {kind === 'drive' ? 'Open in Drives' : 'Open in Charging'}
          </Link>
        </div>
      )}
    </li>
  );
}

function Route(props: { vehicleId: string; driveId: number }) {
  const { data: drive, isError } = useDrive(props.vehicleId, props.driveId);
  const trail = useMemo(() => drive?.points.map((p): [number, number] => [p.lat, p.lon]), [drive]);
  const end = trail?.at(-1);
  if (isError) return <Missing>Couldn’t load this drive.</Missing>;
  if (!trail) return <SkeletonBlock height="14rem" />;
  if (!end) return <Missing>No GPS from the vehicle during this drive.</Missing>;
  return (
    <div className="h-56 overflow-hidden rounded-lg">
      <VehicleMap lat={end[0]} lon={end[1]} trail={trail} height="100%" follow={false} />
    </div>
  );
}

function Curve(props: { vehicleId: string; sessionId: number }) {
  const { vehicleId, sessionId } = props;
  const {
    data: curve,
    isPending,
    isError,
  } = useQuery({
    // As on the Charging page, so opening it there has it already.
    queryKey: ['chargingCurve', vehicleId, sessionId],
    queryFn: () => api.chargingCurve(vehicleId, sessionId),
  });
  if (isError) return <Missing>Couldn’t load this charge.</Missing>;
  return <CurveChart curve={curve} loading={isPending} />;
}

const Missing = (props: { children: string }) => (
  <p role="status" className="py-4 text-center text-sm text-(--text-muted)">
    {props.children}
  </p>
);
