import { useLayoutEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { isTeslaMateVehicle } from '@server/teslamate/ids';
import {
  useAskSettings,
  useLiveState,
  useOrders,
  useStatus,
  useUnitPreferences,
  useVehicles,
} from './api/hooks';
import { AskIcon, DeliveryIcon } from './components/AppIcons';
import { MobileBar, NAV, Sidebar } from './components/AppNav';
import { PageHeader } from './components/PageHeader';
import { AskPage } from './features/ask/AskPage';
import { useAskConversation } from './features/ask/conversation';
import { ASK_NAME } from './features/ask/name';
import { ChargingPage } from './features/charging/ChargingPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { DrivesPage } from './features/drives/DrivesPage';
import { HealthPage } from './features/health/HealthPage';
import { HistoryPage } from './features/history/HistoryPage';
import { LoginPage } from './features/auth/LoginPage';
import { RivianConnectPage } from './features/auth/RivianConnectPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { TripPage } from './features/trips/TripPage';
import { TripsPage } from './features/trips/TripsPage';
import { OutsideServicesPage } from './features/auth/OutsideServicesPage';
import { SetupPage } from './features/auth/SetupPage';
import { AwaitingDeliveryPage, DeliveryPage } from './features/orders/OrderPages';
import { modelName } from './features/orders/journey';
import { loadVehicleId, saveVehicleId, shownVehicleId } from './lib/vehicleChoice';

/** On its way: the order is home. Delivered, Overview's Vehicle section links to it. */
const DELIVERY_NAV = { to: '/', label: 'Delivery', icon: <DeliveryIcon /> };

const ASK_NAV = { to: '/ask', label: ASK_NAME, icon: <AskIcon /> };

export default function App() {
  const { data: status, isLoading, refetch } = useStatus();

  if (isLoading || !status) {
    return (
      <div className="delayed-fade-in flex h-full items-center justify-center text-(--text-muted)">
        Loading…
      </div>
    );
  }

  if (status.needsSetup) return <SetupPage onDone={() => refetch()} />;
  // On a first boot with APP_PASSWORD, signing in is step 1 of setup.
  if (!status.authed) {
    return <LoginPage setup={status.signInStartsSetup} onDone={() => refetch()} />;
  }
  // TeslaMate alone is enough to show something; Rivian can be connected later.
  if (!status.rivianConnected && !status.teslamateConfigured) {
    return (
      <RivianConnectPage
        mockMode={status.mockMode}
        reauth={status.rivianAuthState === 'unauthenticated'}
        // Also shown after setup, when APP_SECRET changes and the tokens are lost.
        setup={status.needsLookupChoice}
        email={status.rivianEmail}
        onDone={() => refetch()}
      />
    );
  }
  // Last step of first-run setup, once the account is connected.
  if (status.needsLookupChoice) return <OutsideServicesPage onDone={() => refetch()} />;
  return <Shell />;
}

/**
 * A new page opens at its top, not at the last page's scroll position. Only
 * the path counts: a page changing its own query (a date, a selection) stays put.
 */
function useScrollToTopOnPageChange() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
}

function Shell() {
  useScrollToTopOnPageChange();
  const { data: vehicles, isPending: vehiclesPending } = useVehicles();
  // Wait for units too, so values don't re-render from the default units.
  const { isPending: unitsPending } = useUnitPreferences();
  // The vehicle last picked in this browser, if the account still lists it.
  const [selectedId, setSelectedId] = useState(loadVehicleId);
  const vehicleId = shownVehicleId(vehicles, selectedId);
  const vehicle = vehicles?.find((v) => v.id === vehicleId);
  useLiveState(vehicleId);
  const { data: status } = useStatus();
  const { data: askSettings } = useAskSettings();
  const conversation = useAskConversation(vehicleId, askSettings);
  // The assistant reads this app's own database, not TeslaMate's.
  const canAsk = vehicleId != null && !isTeslaMateVehicle(vehicleId);
  const { data: orders } = useOrders(status?.rivianConnected ?? false);

  // Before delivery the account lists no vehicle: home is the order on its way.
  const waiting = orders?.journeys.find((j) => !j.delivered);
  const hasJourney = orders?.journeys.some((j) => j.delivered && j.vehicleId === vehicleId);
  const nav = {
    vehicles,
    vehicleId,
    onSelectVehicle: (id: string) => {
      setSelectedId(id);
      saveVehicleId(id);
    },
    items: !vehicleId ? [DELIVERY_NAV] : canAsk && askSettings?.enabled ? [...NAV, ASK_NAV] : NAV,
    pending: !vehicleId && waiting ? { name: modelName(waiting), detail: 'On its way' } : undefined,
  };

  return (
    <div className="min-h-full lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <Sidebar {...nav} />
      {/* A page marked data-fill-page is as tall as the screen, to keep its foot at the bottom. */}
      <div className="flex min-h-full min-w-0 flex-col has-data-fill-page:min-h-dvh">
        <MobileBar {...nav} />
        <main className="w-full max-w-360 flex-1 px-4 pb-12 has-data-fill-page:flex has-data-fill-page:flex-col has-data-fill-page:pb-0 sm:px-6 lg:px-10 lg:pt-8 xl:px-12">
          {vehiclesPending || unitsPending ? null : (
            <Routes>
              {/* Settings needs no vehicle, so a broken connection can always be fixed. */}
              <Route path="/settings" element={<SettingsPage />} />
              {vehicleId ? (
                <>
                  <Route
                    path="/"
                    element={
                      <DashboardPage
                        vehicleId={vehicleId}
                        vehicle={vehicle}
                        hasJourney={hasJourney}
                      />
                    }
                  />
                  <Route path="/history" element={<HistoryPage vehicleId={vehicleId} />} />
                  <Route path="/drives" element={<DrivesPage vehicleId={vehicleId} />} />
                  <Route path="/trips" element={<TripsPage vehicleId={vehicleId} />} />
                  <Route path="/trips/:tripId" element={<TripPage vehicleId={vehicleId} />} />
                  <Route
                    path="/vehicle"
                    element={<DeliveryPage vehicleId={vehicleId} vehicleName={vehicle?.name} />}
                  />
                  <Route path="/charging" element={<ChargingPage vehicleId={vehicleId} />} />
                  <Route
                    path="/health"
                    element={
                      <>
                        <PageHeader title="Health" />
                        <HealthPage vehicleId={vehicleId} model={vehicle?.model} />
                      </>
                    }
                  />
                  {canAsk && (
                    <Route
                      path="/ask"
                      element={
                        <AskPage
                          key={vehicleId}
                          vehicleId={vehicleId}
                          conversation={conversation}
                        />
                      }
                    />
                  )}
                  <Route path="*" element={<Navigate to="/" replace />} />
                </>
              ) : (
                <>
                  <Route
                    path="/"
                    element={
                      <AwaitingDeliveryPage
                        vehiclesFailed={!vehicles}
                        rivianConnected={status?.rivianConnected ?? false}
                      />
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </>
              )}
            </Routes>
          )}
        </main>
      </div>
    </div>
  );
}
