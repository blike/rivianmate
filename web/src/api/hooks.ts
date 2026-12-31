import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LiveSessionData, NotificationSettingsUpdate, VehicleState } from '@server/api-types';
import { LIST_LIMIT } from '@server/list-page';
import { isTeslaMateVehicle } from '@server/teslamate/ids';
import { localKey } from '../lib/drives';
import { location, type VehicleFix } from '../lib/state';
import { DEFAULT_UNITS, unitFormatter } from '../lib/units';
import {
  ApiError,
  api,
  type AskSettingsDto,
  type AskSettingsUpdate,
  type AskSwitchUpdate,
  type CreateApiKeyInput,
  type DriveDetailDto,
  type DriverDto,
  type TeslaMateSettingsDto,
  type ChargingSettings,
  type LookupSettings,
  type SavedLocation,
  type SavedLocationInput,
  type TripActivityRef,
  type TripInput,
  type TripSummaryDto,
  type UnitPreferences,
} from './client';

export function useStatus() {
  return useQuery({ queryKey: ['status'], queryFn: api.status, staleTime: 5000 });
}

export function useVehicles(enabled = true) {
  return useQuery({ queryKey: ['vehicles'], queryFn: api.vehicles, enabled });
}

/** Re-reads the names Rivian has for the account's vehicles. */
export function useRefreshVehicleNames() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.refreshVehicleNames(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['vehicles'] }),
    onError: () => {
      // A rejected session can stop Rivian tracking, which status reports.
      void queryClient.invalidateQueries({ queryKey: ['status'] });
    },
  });
}

/**
 * Each vehicle order's journey. Rivian is asked every 15 minutes about
 * orders on their way, so checking the server more often finds nothing new.
 */
export function useOrders(enabled = true) {
  return useQuery({
    queryKey: ['orders'],
    queryFn: api.orders,
    enabled,
    refetchInterval: (query) =>
      query.state.data && query.state.data.checkedAt == null ? 10_000 : 5 * 60_000,
  });
}

export function useVehicleState(vehicleId: string | undefined) {
  return useQuery({
    queryKey: ['vehicleState', vehicleId],
    queryFn: () => api.vehicleState(vehicleId!),
    enabled: !!vehicleId,
    staleTime: Infinity,
    retry: 1,
  });
}

/**
 * Opens the SSE stream and writes updates into the query cache so every
 * component reading ['vehicleState', id] re-renders live.
 */
export function useLiveState(vehicleId: string | undefined) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!vehicleId) return;
    const source = new EventSource(`/api/vehicles/${vehicleId}/live`);
    source.addEventListener('state', (event) => {
      const state = JSON.parse((event as MessageEvent).data) as VehicleState;
      queryClient.setQueryData(['vehicleState', vehicleId], state);
      // Kept as they arrive, not as pages redraw: updates that come together
      // (or in a background tab) are drawn once, which would skip a fix.
      const fix = location(state);
      if (fix) {
        queryClient.setQueryData<LiveFix[]>(['liveFixes', vehicleId], (fixes = []) =>
          withFix(fixes, fix),
        );
      }
    });
    source.addEventListener('charging', (event) => {
      const session = JSON.parse((event as MessageEvent).data) as LiveSessionData | null;
      queryClient.setQueryData(['liveCharging', vehicleId], session);
    });
    return () => source.close();
  }, [vehicleId, queryClient]);
}

export type LiveFix = Pick<VehicleFix, 'lat' | 'lon' | 'ts'>;

/** How long live GPS fixes are kept: well past the drive's refresh, which stores them. */
const FIXES_KEPT_MS = 10 * 60_000;

/**
 * The fixes kept with a new one from the stream: a repeat isn't added, nor a
 * fix older than the last (a navigation fix taken a moment before the GPS fix
 * already drawn, which would step the trail back), and old ones go.
 */
export function withFix(fixes: LiveFix[], fix: LiveFix): LiveFix[] {
  const last = fixes.at(-1);
  if (last && Date.parse(fix.ts) <= Date.parse(last.ts)) return fixes;
  const from = Date.parse(fix.ts) - FIXES_KEPT_MS;
  return [...fixes.filter((f) => Date.parse(f.ts) > from), fix];
}

/** The fixes the live stream has sent recently, as the map shows them, oldest first. */
export function useLiveFixes(vehicleId: string): LiveFix[] {
  const { data } = useQuery<LiveFix[]>({
    queryKey: ['liveFixes', vehicleId],
    queryFn: () => [],
    enabled: false,
    staleTime: Infinity,
  });
  // The same empty list each time, so what's built from it can be kept.
  return data ?? NO_FIXES;
}

const NO_FIXES: LiveFix[] = [];

export function useLiveCharging(vehicleId: string | undefined) {
  return useQuery<LiveSessionData | null>({
    queryKey: ['liveCharging', vehicleId],
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
  });
}

/** Anything still under way (a drive, navigation) refreshes this often. */
const LIVE_REFRESH_MS = 15_000;
/** A listing with older pages loaded refreshes at most this often. */
const OLDER_PAGES_REFRESH_MS = 5 * 60_000;

/** The newest drives, or with `since`, all of them from then on. */
export const drivesQuery = (vehicleId: string, since?: Date) =>
  queryOptions({
    queryKey: since ? ['drives', vehicleId, since.toISOString()] : ['drives', vehicleId],
    queryFn: () => api.drives(vehicleId, { from: since }),
    // A drive in progress grows by the second.
    refetchInterval: (query) =>
      query.state.data?.some((d) => !d.endedAt) ? LIVE_REFRESH_MS : 60_000,
    placeholderData: since ? keepPreviousData : undefined,
  });

export function useDrives(vehicleId: string, since?: Date) {
  return useQuery(drivesQuery(vehicleId, since));
}

/** Which page to read: the newest (neither), the next older, or the next newer. */
export type PageParam = { before?: Date; after?: Date };

/**
 * A listing read a page at a time, newest first: `items` so far, and
 * `loadOlder` for the next page while there may be more. `jumpTo` opens
 * it part way back instead, at the records that started before a time,
 * so going to a date years back reads one page rather than every page
 * since; `loadNewer` then reads the pages above, and `jumpTo(null)` goes
 * back to the newest.
 */
export function usePages<T extends { startedAt: string }>(
  queryKey: readonly unknown[],
  fetchPage: (page: PageParam) => Promise<T[]>,
  refetchInterval: (items: T[]) => number,
) {
  const [anchor, setAnchor] = useState<Date | null>(null);
  const query = useInfiniteQuery({
    queryKey: anchor ? [...queryKey, 'before', anchor.toISOString()] : queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: (anchor ? { before: anchor } : {}) as PageParam,
    // A full page may have more behind it.
    getNextPageParam: (last: T[]): PageParam | undefined =>
      last.length >= LIST_LIMIT ? { before: new Date(last.at(-1)!.startedAt) } : undefined,
    // Above a list opened part way back: the newer ones, while a page of them comes back full.
    getPreviousPageParam: (first: T[], _all, firstParam): PageParam | undefined => {
      const top = first[0];
      if (!top) return undefined;
      if (firstParam.after)
        return first.length >= LIST_LIMIT ? { after: new Date(top.startedAt) } : undefined;
      return firstParam.before ? { after: new Date(top.startedAt) } : undefined;
    },
    // A refresh refetches every page loaded, so once more than one is, less often.
    refetchInterval: (q) => {
      const pages = q.state.data?.pages ?? [];
      const ms = refetchInterval(pages.flat());
      return pages.length > 1 ? Math.max(ms, OLDER_PAGES_REFRESH_MS) : ms;
    },
    // Opening it elsewhere keeps what's listed until the new place is read.
    placeholderData: keepPreviousData,
  });
  const items = useMemo(() => query.data?.pages.flat(), [query.data]);
  const { hasNextPage, hasPreviousPage, isFetchingNextPage, isFetchingPreviousPage } = query;
  const { fetchNextPage, fetchPreviousPage } = query;
  const loadOlder = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const loadNewer = useCallback(() => {
    if (hasPreviousPage && !isFetchingPreviousPage) void fetchPreviousPage();
  }, [hasPreviousPage, isFetchingPreviousPage, fetchPreviousPage]);
  // Anything at or past now is the newest.
  const jumpTo = useCallback(
    (before: Date | null) => setAnchor(before && before.getTime() <= Date.now() ? before : null),
    [],
  );
  return {
    items,
    isPending: query.isPending,
    /** Still showing the last place while one it's been opened at is read. */
    moving: query.isPlaceholderData,
    hasOlder: hasNextPage,
    loadingOlder: isFetchingNextPage,
    loadOlder,
    /** Opened part way back, so there are newer ones above. */
    hasNewer: hasPreviousPage,
    loadingNewer: isFetchingPreviousPage,
    loadNewer,
    jumpTo,
  };
}

export type Pages<T extends { startedAt: string } = { startedAt: string }> = ReturnType<
  typeof usePages<T>
>;

/** Every drive, a page at a time, for the Drives page. */
export function useDrivePages(vehicleId: string) {
  // Under the drives key, so whatever refreshes drives refreshes these.
  return usePages(
    ['drives', vehicleId, 'pages'],
    (page) => api.drives(vehicleId, page),
    (items) => (items.some((d) => !d.endedAt) ? LIVE_REFRESH_MS : 60_000),
  );
}

/** Every charging session, a page at a time, for the Charging page. */
export function useChargingPages(vehicleId: string) {
  return usePages(
    ['chargingSessions', vehicleId, 'pages'],
    (page) => api.chargingSessions(vehicleId, page),
    () => 60_000,
  );
}

/** When drive history starts, which charging history can reach back before. */
export function useDriveCoverage(vehicleId: string) {
  return useQuery({
    queryKey: ['driveCoverage', vehicleId],
    queryFn: () => api.driveCoverage(vehicleId),
    staleTime: 10 * 60_000,
  });
}

/** When charging history starts, so going to a date reaches back no further. */
export function useChargingCoverage(vehicleId: string) {
  return useQuery({
    queryKey: ['chargingCoverage', vehicleId],
    queryFn: () => api.chargingCoverage(vehicleId),
    staleTime: 10 * 60_000,
  });
}

export function useDrive(vehicleId: string, driveId: number | null) {
  return useQuery({
    // Drive ids are per source, so a Rivian and a TeslaMate drive can share one.
    queryKey: ['drive', vehicleId, driveId],
    queryFn: () => api.drive(vehicleId, driveId!),
    enabled: driveId != null,
    refetchInterval: (query) =>
      query.state.data && !query.state.data.endedAt ? LIVE_REFRESH_MS : false,
    // Keep the previous drive on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}

/** The vehicle's drivers, to pick a drive's from. */
export function useDrivers(vehicleId: string, enabled = true) {
  return useQuery({
    queryKey: ['drivers', vehicleId],
    queryFn: () => api.drivers(vehicleId),
    enabled,
    staleTime: 10 * 60_000,
  });
}

/** A drive or charge to read the pack's temperature over; `to` is null while under way. */
export interface PackTempSpan {
  kind: 'drive' | 'charge';
  id: number;
  from: string;
  to: string | null;
}

/** The pack's cell temperatures over a drive or charge (none for TeslaMate vehicles). */
export function usePackTemps(vehicleId: string, span: PackTempSpan | undefined) {
  return useQuery({
    queryKey: ['packTemps', vehicleId, span?.kind, span?.id, span?.to ?? 'live'],
    queryFn: () =>
      api.history(vehicleId, 'temp', new Date(span!.from), new Date(span!.to ?? Date.now()), 'raw'),
    enabled: span != null && !isTeslaMateVehicle(vehicleId),
    refetchInterval: span && span.to == null ? LIVE_REFRESH_MS : false,
    placeholderData: keepPreviousData,
  });
}

/** Picks who drove a drive (null for nobody), shown at once and kept over the vehicle's profile. */
export function useSetDriveDriver(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pick: { driveId: number; driver: DriverDto | null }) =>
      api.setDriveDriver(pick.driveId, pick.driver?.id ?? null),
    onMutate: async ({ driveId, driver }) => {
      const key = ['drive', vehicleId, driveId];
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<DriveDetailDto>(
        key,
        (d) => d && { ...d, driver: driver && { ...driver, source: 'manual' } },
      );
    },
    // Listings by driver (History's efficiency) follow too.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['drive', vehicleId] });
      void queryClient.invalidateQueries({ queryKey: ['drives', vehicleId] });
    },
  });
}

/** The newest sessions, or with `since`, all of them from then on. */
export const chargingSessionsQuery = (vehicleId: string, since?: Date) =>
  queryOptions({
    queryKey: since
      ? ['chargingSessions', vehicleId, since.toISOString()]
      : ['chargingSessions', vehicleId],
    queryFn: () => api.chargingSessions(vehicleId, { from: since }),
    refetchInterval: 60_000,
    placeholderData: since ? keepPreviousData : undefined,
  });

export function useChargingSessions(vehicleId: string, since?: Date) {
  return useQuery(chargingSessionsQuery(vehicleId, since));
}

/**
 * When the vehicle was plugged in, read only while it is. Keyed by that, so
 * plugging in reads it afresh; it can't change until it's unplugged.
 */
export function usePluggedInAt(vehicleId: string, plugged: boolean) {
  return useQuery({
    queryKey: ['pluggedIn', vehicleId, plugged],
    queryFn: async () => {
      const { pluggedInAt } = await api.pluggedIn(vehicleId);
      return pluggedInAt != null ? Date.parse(pluggedInAt) : null;
    },
    enabled: plugged,
    staleTime: Infinity,
  });
}

/** The charging and departure schedules set in the Rivian app. */
export function useSchedules(vehicleId: string) {
  return useQuery({
    queryKey: ['schedules', vehicleId],
    queryFn: () => api.schedules(vehicleId),
    refetchInterval: 5 * 60_000,
  });
}

export function useInsights(vehicleId: string) {
  return useQuery({
    queryKey: ['insights', vehicleId],
    queryFn: () => api.insights(vehicleId),
    // Navigation progress changes by the second; other readings slowly.
    refetchInterval: (query) => (query.state.data?.navigation ? LIVE_REFRESH_MS : 60_000),
  });
}

/**
 * The last full days of parked energy. They only change at midnight, so a
 * page left open picks the new day up within the half hour.
 */
export function useParkedDays(vehicleId: string | undefined, days = 7) {
  return useQuery({
    queryKey: ['parkedDays', vehicleId, days],
    queryFn: () => api.parkedDays(vehicleId!, days),
    enabled: !!vehicleId,
    staleTime: 30 * 60_000,
    refetchInterval: 30 * 60_000,
  });
}

export function useUnitPreferences() {
  return useQuery({ queryKey: ['units'], queryFn: api.units, staleTime: Infinity });
}

/** App-wide unit preferences plus ready-made formatters. */
export function useUnits() {
  const { data } = useUnitPreferences();
  const units = data ?? DEFAULT_UNITS;
  // Stable identity per unit choice so consumers can use it as a dependency.
  return useMemo(
    () => unitFormatter({ distance: units.distance, temperature: units.temperature }),
    [units.distance, units.temperature],
  );
}

export function useSetUnits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (units: UnitPreferences) => api.setUnits(units),
    onMutate: (units) => queryClient.setQueryData(['units'], units),
    onSuccess: (units) => queryClient.setQueryData(['units'], units),
    onError: () => queryClient.invalidateQueries({ queryKey: ['units'] }),
  });
}

export function useLookupSettings() {
  return useQuery({ queryKey: ['lookups'], queryFn: api.lookups, staleTime: Infinity });
}

export function useSetLookupSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (lookups: LookupSettings) => api.setLookups(lookups),
    onMutate: (lookups) => queryClient.setQueryData(['lookups'], lookups),
    onSuccess: (lookups) => {
      queryClient.setQueryData(['lookups'], lookups);
      // Unnamed places show their coordinates only while address lookups are off.
      void queryClient.invalidateQueries({ queryKey: ['drives'] });
      void queryClient.invalidateQueries({ queryKey: ['drive'] });
    },
    onError: () => queryClient.invalidateQueries({ queryKey: ['lookups'] }),
  });
}

export function useChargingSettings() {
  return useQuery({
    queryKey: ['chargingSettings'],
    queryFn: api.chargingSettings,
    staleTime: Infinity,
  });
}

export function useSetChargingSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: ChargingSettings) => api.setChargingSettings(settings),
    onSuccess: (settings) => {
      queryClient.setQueryData(['chargingSettings'], settings);
      // Estimated costs are shown in this currency.
      void queryClient.invalidateQueries({ queryKey: ['chargingSessions'] });
    },
  });
}

export function useLocations() {
  return useQuery({
    queryKey: ['savedLocations'],
    queryFn: api.savedLocations,
    staleTime: Infinity,
  });
}

/** Saves (with an id) or adds a location, or deletes one. */
export function useSaveLocation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      change:
        | { kind: 'save'; id: number | null; location: SavedLocationInput }
        | { kind: 'delete'; id: number },
    ): Promise<SavedLocation | void> =>
      change.kind === 'delete'
        ? api.deleteLocation(change.id)
        : change.id == null
          ? api.createLocation(change.location)
          : api.updateLocation(change.id, change.location),
    onSuccess: () => {
      // Session prices and drive and session names come from locations.
      for (const key of ['savedLocations', 'chargingSessions', 'drives', 'drive'])
        void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
}

export function useNotificationSettings() {
  return useQuery({ queryKey: ['notificationSettings'], queryFn: api.notificationSettings });
}

export function useSetNotificationSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: NotificationSettingsUpdate) => api.setNotificationSettings(settings),
    onSuccess: (settings) => queryClient.setQueryData(['notificationSettings'], settings),
  });
}

export function useTestNotifications() {
  return useMutation({ mutationFn: api.testNotifications });
}

export function useVersion() {
  return useQuery({ queryKey: ['version'], queryFn: api.version, staleTime: Infinity });
}

export function useRivianDiagnostics(live = true) {
  return useQuery({
    queryKey: ['rivianDiagnostics'],
    queryFn: api.rivianDiagnostics,
    refetchInterval: live ? 10_000 : false,
  });
}

export function useRivianDisconnect() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.rivianDisconnect,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['status'] }),
  });
}

export function useTeslaMate(live = true) {
  return useQuery({
    queryKey: ['teslamate'],
    queryFn: api.teslamate,
    refetchInterval: live ? 10_000 : false,
  });
}

/** Uploads waiting and past imports, polled while one is running. */
export function useImports() {
  return useQuery({
    queryKey: ['imports'],
    queryFn: api.imports,
    refetchInterval: (query) =>
      query.state.data?.batches.some((b) => b.status === 'running') ? 2000 : false,
  });
}

/** An import or its undo changes what nearly every page shows. */
export function useRefreshAfterImport() {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries(), [queryClient]);
}

/** Saving or removing TeslaMate changes which vehicles there are. */
function useOnTeslaMateSaved() {
  const queryClient = useQueryClient();
  return (settings: TeslaMateSettingsDto) => {
    queryClient.setQueryData(['teslamate'], settings);
    void queryClient.invalidateQueries({ queryKey: ['vehicles'] });
    void queryClient.invalidateQueries({ queryKey: ['status'] });
  };
}

export function useSetTeslaMate() {
  const onSuccess = useOnTeslaMateSaved();
  return useMutation({ mutationFn: (url: string) => api.setTeslamate(url), onSuccess });
}

export function useRemoveTeslaMate() {
  const onSuccess = useOnTeslaMateSaved();
  return useMutation({ mutationFn: api.removeTeslamate, onSuccess });
}

export function useAskSettings() {
  return useQuery({
    queryKey: ['askSettings'],
    queryFn: api.askSettings,
    // Says where questions go, so a change on another device should show.
    refetchOnWindowFocus: 'always',
  });
}

/** Saves what `save` sends, and shows what's then stored. */
function useSaveAsk<T>(save: (change: T) => Promise<AskSettingsDto>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: save,
    // A read begun earlier would put the old settings back.
    onMutate: () => queryClient.cancelQueries({ queryKey: ['askSettings'] }),
    onSuccess: (settings) => queryClient.setQueryData(['askSettings'], settings),
    onError: () => queryClient.invalidateQueries({ queryKey: ['askSettings'] }),
  });
}

export const useSetAskSettings = () =>
  useSaveAsk((settings: AskSettingsUpdate) => api.setAskSettings(settings));
export const useSetAskSwitch = () =>
  useSaveAsk((change: AskSwitchUpdate) => api.setAskSwitch(change));

/** The models offered at an address as entered. */
export function useAskModels() {
  return useMutation({ mutationFn: api.askModels });
}

/** Tries settings as entered, without saving them. */
export function useTestAsk() {
  return useMutation({ mutationFn: (settings: AskSettingsUpdate) => api.testAsk(settings) });
}

/** How often a trip still under way looks for drives and charges that finished since. */
const OPEN_TRIP_REFRESH_MS = 60_000;

/** Dated and not past its last day, so what's driven is still joining it. */
function stillOpen(trip: { startDate: string | null; endDate: string | null }): boolean {
  const today = localKey(new Date());
  return trip.startDate != null && (trip.endDate == null || trip.endDate >= today);
}

/** The server said there's no such thing (or none this vehicle can reach). */
export const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404;

/** The vehicle's trips, newest journey first. */
export function useTrips(vehicleId: string, enabled = true) {
  return useQuery({
    queryKey: ['trips', vehicleId],
    queryFn: () => api.trips(vehicleId),
    enabled,
    refetchInterval: (q) => (q.state.data?.some(stillOpen) ? OPEN_TRIP_REFRESH_MS : false),
  });
}

export function useTrip(vehicleId: string, tripId: number) {
  return useQuery({
    queryKey: ['trips', vehicleId, tripId],
    queryFn: () => api.trip(vehicleId, tripId),
    // Not there won't change on asking again; a dropped connection might.
    retry: (failures, error) => !isNotFound(error) && failures < 2,
    refetchInterval: (q) =>
      q.state.data && stillOpen(q.state.data) ? OPEN_TRIP_REFRESH_MS : false,
  });
}

/** `open`: the trip is still taking in drives, so its lines can grow. */
export function useTripRoute(vehicleId: string, tripId: number, open = false) {
  return useQuery({
    queryKey: ['trips', vehicleId, tripId, 'route'],
    queryFn: () => api.tripRoute(vehicleId, tripId),
    refetchInterval: open ? OPEN_TRIP_REFRESH_MS : false,
  });
}

/** Which trip each of the vehicle's activities is in. */
export function useTripAssignments(vehicleId: string) {
  return useQuery({
    queryKey: ['trips', vehicleId, 'assignments'],
    queryFn: () => api.tripAssignments(vehicleId),
  });
}

/** What can go in a trip over a window of time. */
export function useTripCandidates(
  vehicleId: string,
  from: Date,
  to: Date,
  enabled: boolean,
  /** The trip being edited, to learn what was taken out of it. */
  tripId?: number,
) {
  return useQuery({
    queryKey: ['trips', vehicleId, 'candidates', from.toISOString(), to.toISOString(), tripId],
    queryFn: () => api.tripCandidates(vehicleId, from, to, tripId),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Everything about trips is under one key, so any change refreshes all of it. */
function useInvalidateTrips(vehicleId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['trips', vehicleId] });
}

export function useUpdateTrip(vehicleId: string, tripId: number) {
  const invalidate = useInvalidateTrips(vehicleId);
  return useMutation({
    mutationFn: (input: TripInput) => api.updateTrip(vehicleId, tripId, input),
    onSuccess: invalidate,
  });
}

/**
 * Deletes a trip. `onDeleted` runs first, to leave its page, and the trip is
 * then taken out of the list where it stands, so nothing reloads or reshuffles.
 */
export function useDeleteTrip(vehicleId: string, tripId: number, onDeleted?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.deleteTrip(vehicleId, tripId),
    onSuccess: () => {
      onDeleted?.();
      queryClient.setQueryData<TripSummaryDto[]>(['trips', vehicleId], (trips) =>
        trips?.filter((t) => t.id !== tripId),
      );
      // This trip's own queries would only refetch to a 404.
      queryClient.removeQueries({ queryKey: ['trips', vehicleId, tripId] });
      // Freed activities show as such next time they're looked at, not now.
      void queryClient.invalidateQueries({ queryKey: ['trips', vehicleId], refetchType: 'none' });
    },
  });
}

/** One save of a trip: made or updated, with what goes in and comes out. */
export interface TripSave {
  /** Null makes the trip. */
  tripId: number | null;
  fields: TripInput;
  add: TripActivityRef[];
  /** Take what's added out of any other trip. */
  move: boolean;
  /** Kept out, so the trip doesn't take them in later. */
  exclude: TripActivityRef[];
  remove: TripActivityRef[];
  /** Told the new trip's id as soon as there is one, so a retry doesn't make another. */
  onCreated?: (id: number) => void;
}

/**
 * Saves a trip whole, then refreshes trips once: a step at a time, each step
 * would redraw the pages showing them. The trip's own figures are fetched
 * before it resolves, so its page opens drawn rather than loading.
 */
export function useSaveTrip(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (v: TripSave) => {
      let id = v.tripId;
      if (id == null) {
        id = (await api.createTrip(vehicleId, v.fields)).id;
        v.onCreated?.(id);
      } else {
        await api.updateTrip(vehicleId, id, v.fields);
      }
      if (v.add.length + v.exclude.length > 0) {
        await api.addTripActivities(vehicleId, id, v.add, v.move, v.exclude);
      }
      for (const r of v.remove) await api.removeTripActivity(vehicleId, id, r.kind, r.id);
      const tripId = id;
      await queryClient.fetchQuery({
        queryKey: ['trips', vehicleId, tripId],
        queryFn: () => api.trip(vehicleId, tripId),
        staleTime: 0,
      });
      return tripId;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['trips', vehicleId] }),
  });
}

/** Puts activities in a trip as they are, clearing any kept out. */
export function useAddTripActivities(vehicleId: string, tripId: number) {
  const invalidate = useInvalidateTrips(vehicleId);
  return useMutation({
    mutationFn: (items: TripActivityRef[]) =>
      api.addTripActivities(vehicleId, tripId, items, false),
    onSuccess: invalidate,
  });
}

export function useRemoveTripActivity(vehicleId: string, tripId: number) {
  const invalidate = useInvalidateTrips(vehicleId);
  return useMutation({
    mutationFn: (v: TripActivityRef) => api.removeTripActivity(vehicleId, tripId, v.kind, v.id),
    onSuccess: invalidate,
  });
}

export function useApiKeys() {
  return useQuery({ queryKey: ['apiKeys'], queryFn: api.apiKeys });
}

export function useCreateApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateApiKeyInput) => api.createApiKey(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['apiKeys'] }),
  });
}

export function useRevokeApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.revokeApiKey(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['apiKeys'] }),
  });
}
