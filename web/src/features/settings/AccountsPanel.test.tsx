// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, type StatusResponse, type TeslaMateSettingsDto } from '../../api/client';
import { vehicle } from '../../testing/fixtures';
import { GeneralSection } from './GeneralSection';

const status: StatusResponse = {
  needsSetup: false,
  authed: true,
  rivianConnected: true,
  rivianAuthState: 'ok',
  rivianEmail: 'owner@example.com',
  mockMode: false,
  teslamateConfigured: false,
  needsLookupChoice: false,
  signInStartsSetup: false,
};

const teslamate: TeslaMateSettingsDto = {
  configured: false,
  preview: null,
  connected: false,
  error: null,
  lastReadAt: null,
  vehicles: [],
};

function renderGeneral(overrides: Partial<StatusResponse> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(['vehicles'], [vehicle]);
  client.setQueryData(['status'], { ...status, ...overrides });
  client.setQueryData(['units'], { distance: 'mi', temperature: 'F' });
  client.setQueryData(['chargingSettings'], { currency: 'USD' });
  client.setQueryData(['lookups'], { addresses: true, weather: true });
  client.setQueryData(['teslamate'], teslamate);
  return render(
    <QueryClientProvider client={client}>
      <GeneralSection parallaxModes={undefined} />
    </QueryClientProvider>,
  );
}

const refreshButton = () =>
  screen.getByRole('button', { name: 'Refresh vehicle names' }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AccountsPanel vehicle name refresh', () => {
  it('refreshes the list after Rivian reports a changed name', async () => {
    const refresh = vi.spyOn(api, 'refreshVehicleNames').mockResolvedValue({ updated: 1 });
    const reload = vi.spyOn(api, 'vehicles').mockResolvedValue([{ ...vehicle, name: 'Renamed' }]);
    renderGeneral();
    expect(screen.getByText('Rover')).toBeTruthy();

    fireEvent.click(refreshButton());

    expect((await screen.findByRole('status')).textContent).toBe('Updated 1 vehicle name');
    expect(screen.getByText('Renamed')).toBeTruthy();
    expect(refresh).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('says when the names already match Rivian’s', async () => {
    vi.spyOn(api, 'refreshVehicleNames').mockResolvedValue({ updated: 0 });
    const reload = vi.spyOn(api, 'vehicles').mockResolvedValue([vehicle]);
    renderGeneral();

    fireEvent.click(refreshButton());

    expect((await screen.findByRole('status')).textContent).toBe('Vehicle names are up to date');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('shows why a refresh failed and lets the user try again', async () => {
    vi.spyOn(api, 'refreshVehicleNames').mockRejectedValue(
      new ApiError('Rivian is not connected', 409),
    );
    vi.spyOn(api, 'status').mockResolvedValue(status);
    renderGeneral();

    fireEvent.click(refreshButton());

    expect((await screen.findByRole('alert')).textContent).toBe('Rivian is not connected');
    expect(refreshButton().disabled).toBe(false);
  });

  it('disables the button while refreshing', async () => {
    let finish!: (value: { updated: number }) => void;
    const pending = new Promise<{ updated: number }>((resolve) => {
      finish = resolve;
    });
    vi.spyOn(api, 'refreshVehicleNames').mockReturnValue(pending);
    vi.spyOn(api, 'vehicles').mockResolvedValue([vehicle]);
    renderGeneral();

    fireEvent.click(refreshButton());

    const busy = (await screen.findByRole('button', { name: 'Refreshing…' })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    await act(async () => finish({ updated: 0 }));
    expect((await screen.findByRole('status')).textContent).toBe('Vehicle names are up to date');
    expect(refreshButton().disabled).toBe(false);
  });

  it('offers Reconnect instead when Rivian has signed out', () => {
    renderGeneral({ rivianConnected: false, rivianAuthState: 'unauthenticated' });
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh vehicle names' })).toBeNull();
  });

  it('has nothing to refresh with only TeslaMate connected', () => {
    renderGeneral({ rivianConnected: false, rivianEmail: null, teslamateConfigured: true });
    expect(screen.queryByRole('button', { name: 'Refresh vehicle names' })).toBeNull();
  });
});
