// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMaplibre } from '../lib/maplibre';
import { VehicleMap } from './VehicleMap';

vi.mock('../lib/maplibre', () => ({ loadMaplibre: vi.fn() }));

const TRAIL: [number, number][] = [
  [34, -116],
  [34.5, -116.5],
  [33, -117],
];

describe('a map that cannot be shown', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const show = () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(<VehicleMap lat={33} lon={-117} trail={TRAIL} follow={false} />);
  };

  it('draws the route alone and says why, without WebGL', async () => {
    vi.mocked(loadMaplibre).mockResolvedValue({
      Map: class {
        constructor() {
          throw new Error('WebGL2 is required');
        }
      },
    } as never);
    show();
    expect((await screen.findByRole('status')).textContent).toContain('acceleration is off');
    expect(screen.getByRole('img', { name: 'The route’s shape' })).toBeTruthy();
  });

  it('says to reload when the map code did not arrive', async () => {
    vi.mocked(loadMaplibre).mockRejectedValue(new Error('404'));
    show();
    expect((await screen.findByRole('status')).textContent).toContain('Reload the page');
  });
});
