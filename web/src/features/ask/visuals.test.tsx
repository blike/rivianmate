// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AskSourceDto } from '../../api/client';
import { BackToAsk } from '../../components/BackToAsk';
import { clock, longDate } from '../../lib/format';
import { AnswerVisuals } from './AnswerVisuals';
import { visualsFor } from './visuals';

vi.mock('../../components/VehicleMap', () => ({
  VehicleMap: (props: { trail: unknown[] }) => <p>map of {props.trail.length} points</p>,
}));
vi.mock('../../components/TrendChart', () => ({ TrendChart: () => <p>a chart</p> }));

const YEAR = { from: '2026-01-01', to: '2026-12-31' };
const DRIVE_UNITS = {
  distance: 'mi',
  energy: 'kWh',
  efficiency: 'mi/kWh (higher is better)',
  outside_temperature: '°F',
  elevation: 'ft',
};
const drives = (groups: object[], over: object = {}): AskSourceDto => ({
  label: 'Drive totals',
  result: { ...YEAR, units: DRIVE_UNITS, groups, ...over },
});
const charging = (groups: object[], currency: string | null = 'USD'): AskSourceDto => ({
  label: 'Charging totals',
  result: { ...YEAR, units: { energy: 'kWh', currency }, groups },
});
const only = (source: AskSourceDto, question = '') => {
  const visuals = visualsFor([source], question);
  expect(visuals).toHaveLength(1);
  return visuals[0]!;
};

describe('visualsFor', () => {
  it('shows one total as figures, what was asked about first', () => {
    const all = { group: 'all', drives: 14, distance: 412.3, energy_used: 178, efficiency: 2.31 };
    const { figures, views } = only(drives([all]), 'How efficient was I this year?');
    expect(views).toEqual([]);
    expect(figures).toEqual([
      { label: 'Efficiency', value: '2.31', unit: 'mi/kWh' },
      { label: 'Distance', value: '412.3', unit: 'mi' },
      { label: 'Energy', value: '178.0', unit: 'kWh' },
      { label: 'Drives', value: '14', unit: '' },
    ]);
  });

  it('charts months in order, with the quiet ones put back', () => {
    const months = [
      { group: '2026-01', distance: 10, efficiency: 2 },
      { group: '2026-04', distance: 30, efficiency: 2.5 },
    ];
    const { views } = only(drives(months), 'How far did I drive each month?');
    expect(views.map((v) => v.id)).toEqual(['distance', 'efficiency']);
    const [distance, efficiency] = views.map((v) => v.chart);
    expect(distance).toMatchObject({ type: 'periods', mark: 'bar' });
    const values = (chart: typeof distance, key: string) =>
      chart!.type === 'periods' ? chart!.rows.map((r) => r.values[key]) : null;
    expect(values(distance, 'distance')).toEqual([10, 0, 0, 30]);
    // No drives isn't an efficiency of zero.
    expect(values(efficiency, 'efficiency')).toEqual([2, null, null, 2.5]);
  });

  it('keeps weeks and days in step across a clock change and a new year', () => {
    const rows = (a: string, b: string) => {
      const chart = only(
        drives([
          { group: a, distance: 1 },
          { group: b, distance: 2 },
        ]),
      ).views[0]!.chart;
      return chart.rows.length;
    };
    expect(rows('week of 2026-10-26', 'week of 2026-11-09')).toBe(3);
    expect(rows('2025-12-30', '2026-01-02')).toBe(4);
    expect(rows('2025-11', '2026-02')).toBe(4);
  });

  it('ranks names, but keeps bands of temperature in their order', () => {
    const labels = (names: string[], question = '') => {
      const groups = names.map((group, i) => ({ group, distance: i + 1, efficiency: i + 1 }));
      const { chart } = only(drives(groups), question).views[0]!;
      return chart.rows.map((r) => r.label);
    };
    expect(labels(['Conserve', 'Sport', 'unknown'])).toEqual(['Sport', 'Conserve', 'Unknown']);
    const bands = ['-10 to -1 °F', '0 to 9 °F'];
    expect(labels(bands, 'Does cold weather matter?')).toEqual(bands);
  });

  it('adds recorded and estimated cost, and says what it leaves out', () => {
    const { figures, notes } = only(
      charging([
        {
          group: 'all',
          charges: 3,
          energy_added: 90,
          recorded_cost: 10.5,
          estimated_cost: 4.25,
          charges_without_cost: 1,
        },
      ]),
      'What have I spent on charging?',
    );
    expect(figures[0]).toEqual({ label: 'Cost', value: '$14.75' });
    expect(notes).toEqual([
      'Cost includes charges priced at your saved rates.',
      '1 charge has no cost.',
    ]);
  });

  it('never puts different currencies on one scale', () => {
    const groups = [
      { group: 'all (SEK)', energy_added: 30, recorded_cost: 90, charges: 1 },
      { group: 'all (USD)', energy_added: 20, recorded_cost: 9, charges: 1 },
    ];
    const { views } = only(charging(groups, null), 'What did charging cost?');
    expect(views.map((v) => v.id)).toEqual(['energy_added', 'charges']);
  });

  it('names a drive by its places, or by its date without them', () => {
    const list = (row: object, order = 'longest'): AskSourceDto => ({
      label: 'Drives',
      result: { ...YEAR, units: DRIVE_UNITS, order, drives: [row] },
      activities: { kind: 'drive', records: [{ id: 5, startedAt: '2026-03-01T17:00:00.000Z' }] },
    });
    // As the app shows times, wherever the tests run.
    const at = '2026-03-01T17:00:00.000Z';
    const when = `${longDate(at)}, ${clock(at)}`;
    const row = { date: '2026-03-01', part_of_day: 'morning', distance: 41, efficiency: 2.4 };
    expect(only(list(row)).records).toEqual([
      {
        id: 5,
        startedAt: '2026-03-01T17:00:00.000Z',
        title: when,
        detail: '2.40 mi/kWh',
        value: '41.0 mi',
      },
    ]);
    const [named] = only(list({ ...row, from: 'Home', to: 'Work' }, 'most efficient')).records;
    expect(named).toMatchObject({
      title: 'Home → Work',
      detail: `${when} · 41.0 mi`,
      value: '2.40 mi/kWh',
    });
  });

  it('draws nothing for an empty result, and each lookup once', () => {
    expect(visualsFor([drives([])], '')).toEqual([]);
    const same = drives([{ group: 'all', distance: 1 }]);
    expect(visualsFor([same, structuredClone(same)], '')).toHaveLength(1);
  });

  it('says what totals are by, and shows places drives end over where they start', () => {
    const by = (grouped_by: string, over: object = {}) =>
      drives(
        [
          { group: 'Home', drives: 2 },
          { group: 'Work', drives: 1 },
        ],
        { grouped_by, ...over },
      );
    const titles = (sources: AskSourceDto[], question = '') =>
      visualsFor(sources, question).map((v) => v.title);
    const both = [by('start place'), by('end place')];
    expect(titles(both, 'Where do I drive most often?')).toEqual(['Drives by destination']);
    expect(titles(both, 'Where do I leave from most?')).toEqual(['Drives by starting place']);
    expect(titles([by('start place')])).toEqual(['Drives by starting place']);
    // Not the same drives, so neither stands in for the other.
    expect(titles([by('start place', { from: '2026-06-01' }), by('end place')])).toHaveLength(2);
    expect(titles([by('drive mode')])).toEqual(['Drives by drive mode']);
  });

  it('leaves out a list that a longer one covers', () => {
    const list = (...ids: number[]): AskSourceDto => ({
      label: 'Charges',
      result: { charges: ids.map(() => ({ home_or_away: 'home', energy_added: 1 })) },
      activities: {
        kind: 'charge',
        records: ids.map((id) => ({ id, startedAt: '2026-03-01T17:00:00.000Z' })),
      },
    });
    const shown = (...lists: AskSourceDto[]) =>
      visualsFor(lists, '').map((v) => v.records.map((r) => r.id));
    expect(shown(list(1), list(1, 2))).toEqual([[1, 2]]);
    expect(shown(list(1, 2), list(2, 3))).toEqual([
      [1, 2],
      [2, 3],
    ]);
  });

  it('shows the last three of many lookups', () => {
    const many = [1, 2, 3, 4].map((distance) => drives([{ group: 'all', distance }]));
    expect(visualsFor(many, '').map((v) => v.figures[0]!.value)).toEqual(['2.0', '3.0', '4.0']);
  });

  it('draws tires, battery capacity, parked energy and the latest status', () => {
    const tires = (group: string) => ({ group, front_left_average: 48, rear_left_average: 47 });
    const pressure = only({
      label: 'Tire pressure',
      result: { units: { pressure: 'psi' }, groups: [tires('2026-01'), tires('2026-02')] },
    }).views[0]!.chart;
    expect(pressure).toMatchObject({
      mark: 'line',
      series: [{ key: 'front_left' }, { key: 'rear_left' }],
    });

    const battery = only({
      label: 'Battery capacity',
      result: {
        first: { date: '2026-01-01', capacity: 131 },
        latest: { date: '2026-02-20', capacity: 129.5 },
        end_of_each_month: [
          { month: '2026-01', capacity: 131 },
          { month: '2026-02', capacity: 129.5 },
        ],
      },
    });
    expect(battery.figures.map((f) => f.value)).toEqual(['131.0', '129.5']);
    expect(battery.views).toHaveLength(1);

    const parked = only({
      label: 'Parked energy',
      result: {
        total: 6,
        average_per_day: 3,
        by_use: { climate: 1, gear_guard: 5, outlets: 0 },
        days: [
          { date: '2026-01-01', energy_used: 2 },
          { date: '2026-01-03', energy_used: 4 },
        ],
      },
    });
    expect(parked.views[0]!.chart).toEqual({
      type: 'categories',
      ranked: true,
      rows: [
        { label: 'Gear guard', value: 5 },
        { label: 'Climate', value: 1 },
      ],
    });
    // The day without a reading is a gap.
    expect(parked.views[1]!.chart.rows[1]).toMatchObject({ values: { energy_used: null } });

    const now = only({
      label: 'Latest status',
      result: {
        units: { distance: 'mi', pressure: 'psi' },
        last_heard_hours_ago: 3,
        battery_level: 61.5,
        tire_pressure: { front_left: 48 },
      },
    });
    expect(now.detail).toBe('As of 3 h ago');
    expect(now.figures.map((f) => f.label)).toEqual(['Battery', 'Front left']);
  });
});

describe('AnswerVisuals', () => {
  afterEach(cleanup);

  const show = (sources: AskSourceDto[], question = '') => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    client.setQueryData(['drive', 'v1', 1], {
      points: [
        { lat: 1, lon: 2 },
        { lat: 3, lon: 4 },
      ],
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AnswerVisuals place="0" vehicleId="v1" sources={sources} question={question} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it('switches between what a chart shows', () => {
    const modes = [
      { group: 'Conserve', distance: 100, efficiency: 2.6 },
      { group: 'Sport', distance: 50, efficiency: 1.9 },
    ];
    show([drives(modes)], 'How far in each mode?');
    expect(screen.getByText('100.0 mi')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Efficiency' }));
    expect(screen.queryByText('100.0 mi')).toBeNull();
    expect(screen.getByText('2.60 mi/kWh')).toBeTruthy();
    expect(screen.queryByText(/is better/)).toBeNull();
  });

  it('shows the top few of many places until asked for the rest', () => {
    const places = Array.from({ length: 40 }, (_, i) => ({ group: `Place ${i}`, drives: 40 - i }));
    show([drives(places, { grouped_by: 'end place' })]);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 40' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(40);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);

    // Bands of temperature only make sense whole.
    cleanup();
    const bands = Array.from({ length: 11 }, (_, i) => ({ group: `${i}0 to ${i}9 °F`, drives: 1 }));
    show([drives(bands)]);
    expect(screen.getAllByRole('listitem')).toHaveLength(11);
  });

  it('opens a drive to its route and links to exactly that one', () => {
    const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    show([
      {
        label: 'Drives',
        result: {
          units: DRIVE_UNITS,
          drives: rows.map((n) => ({ date: '2026-03-01', from: `Place ${n}`, distance: n })),
        },
        activities: {
          kind: 'drive',
          records: rows.map((id) => ({ id, startedAt: '2026-03-01T17:00:00.000Z' })),
        },
      },
    ]);
    expect(screen.queryByText(/Place 6/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 9' }));
    expect(screen.getByText(/Place 6/)).toBeTruthy();

    expect(screen.queryByText('map of 2 points')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Place 1/ }));
    expect(screen.getByText('map of 2 points')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in Drives' }).getAttribute('href')).toBe(
      '/drives?id=1&at=2026-03-01T17%3A00%3A00.000Z',
    );
  });

  it('comes back from a drive to the same place in the answer', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const source: AskSourceDto = {
      label: 'Drives',
      result: { units: DRIVE_UNITS, drives: rows.map((n) => ({ from: `Place ${n}` })) },
      activities: {
        kind: 'drive',
        records: rows.map((id) => ({ id, startedAt: '2026-03-01T17:00:00.000Z' })),
      },
    };
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(['drive', 'v1', 7], { points: [{ lat: 1, lon: 2 }] });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/ask']}>
          <Routes>
            <Route
              path="/ask"
              element={<AnswerVisuals place="0" vehicleId="v1" sources={[source]} question="" />}
            />
            <Route path="/drives" element={<BackToAsk />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show all 9' }));
    fireEvent.click(screen.getByRole('button', { name: /Place 7/ }));
    fireEvent.click(screen.getByRole('link', { name: 'Open in Drives' }));
    expect(screen.queryByText(/Place 7/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Back to AI Assistant/ }));
    const row = await screen.findByRole('button', { name: /Place 7/ });
    expect(row.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
  });
});
