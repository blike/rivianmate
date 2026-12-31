import { type ReactNode, useState } from 'react';
import type { AskSourceDto } from '../../api/client';
import { Dialog } from '../../components/Dialog';
import { Tip } from '../../components/Tip';
import { AskSources } from './AskSources';

/** What can be done with an answer: see the figures behind it, or copy it. */
export function AnswerActions(props: { answer: string; sources: readonly AskSourceDto[] }) {
  const { answer, sources } = props;
  const [showing, setShowing] = useState(false);
  return (
    // Not news to a screen reader when a button changes or the figures open.
    <div aria-live="off" className="mt-2">
      {sources.length === 0 && (
        <p className="mb-1 text-xs text-(--text-muted)">Answered without looking up any data.</p>
      )}
      {/* Out by a button's padding, so the first icon lines up with the text. */}
      <div className="-ml-2 flex">
        {sources.length > 0 && (
          <IconButton label="Data used" onClick={() => setShowing(true)}>
            <path d="M3 3.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM2 6.5h12M2 9.5h12M6.5 6.5v6" />
          </IconButton>
        )}
        <CopyButton text={answer} />
      </div>
      <Dialog open={showing} title="Data used" wide onClose={() => setShowing(false)}>
        {/* Scrolls by itself, so Close stays in reach. */}
        <div className="max-h-[60dvh] overflow-y-auto">
          <AskSources sources={sources} />
        </div>
        <div className="mt-5 flex justify-end">
          <button type="button" className="btn-secondary" onClick={() => setShowing(false)}>
            Close
          </button>
        </div>
      </Dialog>
    </div>
  );
}

/** Left out where the browser has no clipboard: over plain HTTP, except on this computer. */
function CopyButton(props: { text: string }) {
  const [copied, setCopied] = useState(false);
  if (typeof navigator === 'undefined' || !navigator.clipboard) return null;
  const copy = () =>
    navigator.clipboard.writeText(props.text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => {
        // Refused by the browser; the button stays as it was.
      },
    );
  return (
    <IconButton label={copied ? 'Copied' : 'Copy answer'} onClick={copy}>
      {copied ? (
        <path d="m3 8.5 3.25 3.25L13 5" />
      ) : (
        <path d="M6.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1ZM3.5 10.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1" />
      )}
    </IconButton>
  );
}

function IconButton(props: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={props.label}>
      <button
        type="button"
        aria-label={props.label}
        className="flex size-8 cursor-pointer items-center justify-center rounded-md text-(--text-muted) transition-colors hover:bg-(--surface-2) hover:text-(--text-primary)"
        onClick={props.onClick}
      >
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {props.children}
        </svg>
      </button>
    </Tip>
  );
}
