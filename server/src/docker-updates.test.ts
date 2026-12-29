import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkDockerUpdate, isUpdateAvailable } from './docker-updates.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('isUpdateAvailable', () => {
  it('detects a newer stable version', () => {
    expect(isUpdateAvailable('0.14.1', '0.15.0')).toBe(true);
  });

  it('returns false when installed is current or newer', () => {
    expect(isUpdateAvailable('0.15.0', '0.15.0')).toBe(false);
    expect(isUpdateAvailable('0.16.0', '0.15.0')).toBe(false);
  });

  it('does not compare missing or non-stable versions', () => {
    expect(isUpdateAvailable(null, '0.15.0')).toBeNull();
    expect(isUpdateAvailable('0.14.1-beta.1', '0.15.0')).toBeNull();
    expect(isUpdateAvailable('0.14.1', 'latest')).toBeNull();
  });
});

describe('checkDockerUpdate', () => {
  it('selects the highest stable version and ignores prereleases', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            { name: '0.14.1' },
            { name: '0.15.0-rc.1' },
            { name: '0.15.0' },
            { name: 'edge' },
            { name: '0.9.0' },
          ],
          next: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkDockerUpdate('testowner/test-pagination', '0.14.1');

    expect(result.latestVersion).toBe('0.15.0');
    expect(result.updateAvailable).toBe(true);
    expect(result.checkedAt).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('follows Docker Hub pagination', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [{ name: '0.14.1' }],
            next: 'https://hub.docker.com/v2/repositories/testowner/test-pages/tags?page=2',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [{ name: '0.16.0' }],
            next: null,
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkDockerUpdate('testowner/test-pages', '0.14.1');

    expect(result.latestVersion).toBe('0.16.0');
    expect(result.updateAvailable).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns an unknown result when pagination exceeds the page limit', async () => {
    const fetchMock = vi.fn();

    for (let page = 1; page <= 10; page++) {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [{ name: page === 1 ? '0.15.0' : '0.14.1' }],
            next: `https://hub.docker.com/v2/repositories/testowner/test-page-limit/tags?page=${page + 1}`,
          }),
          { status: 200 },
        ),
      );
    }

    vi.stubGlobal('fetch', fetchMock);

    const result = await checkDockerUpdate('testowner/test-page-limit', '0.14.1');

    expect(result).toEqual({
      latestVersion: null,
      updateAvailable: null,
      checkedAt: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it('does not follow pagination URLs outside Docker Hub', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [{ name: '0.14.1' }],
          next: 'https://example.com/steal-data',
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkDockerUpdate('testowner/test-untrusted-next', '0.14.1');

    expect(result.latestVersion).toBeNull();
    expect(result.updateAvailable).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns an unknown result when Docker Hub is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Unavailable', { status: 503 })));

    const result = await checkDockerUpdate('testowner/test-unavailable', '0.14.1');

    expect(result).toEqual({
      latestVersion: null,
      updateAvailable: null,
      checkedAt: null,
    });
  });

  it('keeps cached results isolated by repository', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [{ name: '0.15.0' }], next: null }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [{ name: '0.14.1' }], next: null }), {
          status: 200,
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const first = await checkDockerUpdate('testowner/repo-a', '0.14.1');
    const second = await checkDockerUpdate('testowner/repo-b', '0.14.1');

    expect(first.latestVersion).toBe('0.15.0');
    expect(second.latestVersion).toBe('0.14.1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed repository names without making a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await checkDockerUpdate('https://example.com/repo', '0.14.1');

    expect(result.latestVersion).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
