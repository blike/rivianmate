import { Link } from 'react-router-dom';
import { useVersion } from '../../api/hooks';
import { Skeleton } from '../../components/LoadingState';
import { SettingsGroup, SettingsHero } from './SettingsControls';
import { REPO_URL, shortCommit, versionLabel } from './version';

function repositoryUrl(repository: string | undefined): string {
  const parts = repository?.split('/');

  if (
    !parts ||
    parts.length !== 2 ||
    !parts.every(
      (part) =>
        part.length > 0 &&
        /^[a-z0-9._-]+$/i.test(part) &&
        /^[a-z0-9]/i.test(part) &&
        /[a-z0-9]$/i.test(part),
    )
  ) {
    return REPO_URL;
  }

  return `https://github.com/${repository}`;
}

function UpdateStatus(props: {
  pending: boolean;
  available: boolean | null | undefined;
  latest: string | null | undefined;
  checkedAt: string | null | undefined;
}) {
  if (props.pending) {
    return <p className="text-xs text-(--text-muted)">Checking for updates…</p>;
  }

  let message: string;
  let color: string;

  if (props.available === true) {
    message = `Update available: v${props.latest}`;
    color = 'text-(--status-warning)';
  } else if (props.available === false) {
    message = 'You are up to date';
    color = 'text-(--status-good)';
  } else {
    message = 'Update status unavailable';
    color = 'text-(--text-muted)';
  }

  const checked = props.checkedAt
    ? `Last checked ${new Date(props.checkedAt).toLocaleString()}`
    : 'No successful check yet';

  return (
    <div className="space-y-1">
      <p className={`text-sm font-medium ${color}`}>{message}</p>
      <p className="text-xs text-(--text-muted)">{checked}</p>
    </div>
  );
}

export function AboutSection() {
  const { data: info, isPending } = useVersion();
  const commit = shortCommit(info?.commit);
  const repoUrl = repositoryUrl(info?.imageRepository);

  return (
    <>
      <SettingsHero
        tone="accent"
        eyebrow="RivianMate"
        headline={isPending ? <Skeleton className="w-[4em]" /> : versionLabel(info)}
        detail={
          isPending ? (
            <Skeleton className="w-[10em]" />
          ) : commit ? (
            <>
              Built from{' '}
              <a
                href={`${repoUrl}/commit/${info!.commit}`}
                target="_blank"
                rel="noreferrer noopener"
                className="text-xs text-(--text-primary) underline-offset-4 hover:underline"
              >
                {commit}
              </a>
            </>
          ) : (
            'Development build'
          )
        }
      />
      <SettingsGroup title="Software updates">
        <div className="px-4 py-3.5">
          <UpdateStatus
            pending={isPending}
            available={info?.updateAvailable}
            latest={info?.latestVersion}
            checkedAt={info?.updateCheckedAt}
          />
        </div>
        {info?.imageRepository && (
          <ExternalRow
            href={`https://hub.docker.com/r/${info.imageRepository}`}
            label="Docker image"
            description={info.imageRepository}
          />
        )}
      </SettingsGroup>
      <SettingsGroup>
        <Link
          to="/changelog"
          className="flex items-center justify-between gap-4 px-4 py-3.5 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-(--surface-2)"
        >
          <span className="min-w-0">
            <span className="block text-sm font-medium">Changelog</span>
            <span className="block text-xs text-(--text-muted)">What changed in each release</span>
          </span>
          <span aria-hidden className="text-(--text-muted)">
            →
          </span>
        </Link>
        <ExternalRow href={repoUrl} label="Source code" description="RivianMate on GitHub" />
        <ExternalRow
          href={`${repoUrl}/issues`}
          label="Report an issue"
          description="Bugs and feature requests"
        />
      </SettingsGroup>
      <SettingsGroup title="Data sources">
        <ExternalRow
          href="https://www.openstreetmap.org/copyright"
          label="OpenStreetMap"
          description="Map data and addresses © OpenStreetMap contributors, under the ODbL"
        />
        <ExternalRow
          href="https://openfreemap.org/"
          label="OpenFreeMap"
          description="Map tiles, built with OpenMapTiles"
        />
        <ExternalRow
          href="https://nominatim.org/"
          label="Nominatim"
          description="Address lookups for drives and charges"
        />
        <ExternalRow
          href="https://open-meteo.com/"
          label="Open-Meteo"
          description="Outside temperature: Open-Meteo.com model data under CC BY 4.0, interpolated along each drive's route"
        />
      </SettingsGroup>
    </>
  );
}

function ExternalRow(props: { href: string; label: string; description: string }) {
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noreferrer noopener"
      className="flex items-center justify-between gap-4 px-4 py-3.5 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-(--surface-2)"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium">{props.label}</span>
        <span className="block text-xs text-(--text-muted)">{props.description}</span>
      </span>
      <svg
        viewBox="0 0 12 12"
        className="h-3.5 w-3.5 shrink-0 text-(--text-muted)"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden
      >
        <path d="M4.5 2.5h5v5M9.5 2.5l-7 7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );
}
