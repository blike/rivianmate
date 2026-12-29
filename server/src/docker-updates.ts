const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_PAGES = 10;
const DOCKER_HUB_API = 'https://hub.docker.com';

interface DockerHubTag {
  name: string;
}

interface DockerHubResponse {
  next?: string | null;
  results?: DockerHubTag[];
}

export interface DockerUpdateInfo {
  latestVersion: string | null;
  updateAvailable: boolean | null;
  checkedAt: string | null;
}

interface CachedUpdate {
  result: DockerUpdateInfo;
  checkedAtMs: number;
}

const cache = new Map<string, CachedUpdate>();

function parseStableVersion(value: string): [number, number, number] | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match) return null;

  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersions(a: string, b: string): number {
  const left = parseStableVersion(a)!;
  const right = parseStableVersion(b)!;

  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i]! - right[i]!;
  }

  return 0;
}

export function isUpdateAvailable(installed: string | null, latest: string | null): boolean | null {
  if (!installed || !latest) return null;
  if (!parseStableVersion(installed) || !parseStableVersion(latest)) return null;

  return compareVersions(latest, installed) > 0;
}

function validRepository(repository: string): boolean {
  const parts = repository.split('/');
  if (parts.length !== 2) return false;

  return parts.every(
    (part) =>
      part.length > 0 &&
      /^[a-z0-9._-]+$/i.test(part) &&
      /^[a-z0-9]/i.test(part) &&
      /[a-z0-9]$/i.test(part),
  );
}

function dockerHubNextUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.origin !== DOCKER_HUB_API) return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function fetchStableVersions(repository: string): Promise<string[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    let nextUrl: string | null =
      `${DOCKER_HUB_API}/v2/repositories/${repository}/tags?page_size=100&ordering=last_updated`;

    const versions = new Set<string>();

    for (let page = 0; nextUrl && page < MAX_PAGES; page++) {
      const response = await fetch(nextUrl, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Docker Hub returned HTTP ${response.status}`);
      }

      const data = (await response.json()) as DockerHubResponse;

      for (const tag of data.results ?? []) {
        if (parseStableVersion(tag.name)) versions.add(tag.name);
      }

      nextUrl = data.next ? dockerHubNextUrl(data.next) : null;

      if (data.next && !nextUrl) {
        throw new Error('Docker Hub returned an invalid pagination URL');
      }
    }

    if (nextUrl) {
      throw new Error(`Docker Hub pagination exceeded ${MAX_PAGES} pages`);
    }

    return [...versions];
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkDockerUpdate(
  repository: string,
  installedVersion: string | null,
): Promise<DockerUpdateInfo> {
  const cached = cache.get(repository);
  const now = Date.now();

  if (cached && now - cached.checkedAtMs < CHECK_INTERVAL_MS) {
    return {
      ...cached.result,
      updateAvailable: isUpdateAvailable(installedVersion, cached.result.latestVersion),
    };
  }

  if (!validRepository(repository)) {
    return {
      latestVersion: cached?.result.latestVersion ?? null,
      updateAvailable: cached
        ? isUpdateAvailable(installedVersion, cached.result.latestVersion)
        : null,
      checkedAt: cached?.result.checkedAt ?? null,
    };
  }

  try {
    const versions = await fetchStableVersions(repository);
    const latestVersion = versions.sort(compareVersions).at(-1) ?? null;

    const result: DockerUpdateInfo = {
      latestVersion,
      updateAvailable: isUpdateAvailable(installedVersion, latestVersion),
      checkedAt: new Date().toISOString(),
    };

    cache.set(repository, { result, checkedAtMs: now });
    return result;
  } catch {
    return {
      latestVersion: cached?.result.latestVersion ?? null,
      updateAvailable: cached
        ? isUpdateAvailable(installedVersion, cached.result.latestVersion)
        : null,
      checkedAt: cached?.result.checkedAt ?? null,
    };
  }
}
