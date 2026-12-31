import { useEffect, useState } from 'react';

/** What the assistant is up to while the model works. Only for fun: none of it is progress. */
export const WAITING_LINES = [
  'Sketching it in the mud',
  'Checking the frunk',
  'Consulting the other sasquatches',
  'Reflecting by the campfire',
  'Regenerating some thoughts',
  'Following the big footprints',
  'Computing at 800 volts',
  'Shifting into Think mode',
  'Grokking the gear tunnel',
  'Pondering the kilowatt-hours',
  'Raising the air suspension for a better view',
  'Preconditioning an answer',
  'Checking the mirrors',
  'Lurking thoughtfully in the trees',
  'Balancing the brain cells',
  'Fording a stream of data',
  'Torque vectoring the facts',
  'Asking a passing moose',
  'Kicking the tires',
  'Scratching a furry chin',
  'Plugging in for a quick think',
  'Avoiding blurry photographs',
  'Reading the odometer twice',
] as const;

const LINE_MS = 3500;
/** Steps through every line, in an order that doesn't look like one. */
const STEP = 7;

/** The line to show, from when the question was asked: the same after leaving and coming back. */
export function waitingLine(since: number, now: number): string {
  const shown = Math.floor(Math.max(0, now - since) / LINE_MS);
  const first = Math.floor(since / 1000);
  return WAITING_LINES[(first + shown * STEP) % WAITING_LINES.length]!;
}

/** Whole seconds since then, counting up. */
export function useSecondsSince(since: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.floor(Math.max(0, now - since) / 1000);
}

/** Something to look at until there's a first step to show. */
export function Waiting(props: { since: number; seconds: number }) {
  const { since, seconds } = props;
  return (
    <p aria-hidden className="flex gap-3 py-1 text-sm text-(--text-muted)">
      <span className="motion-safe:animate-pulse">
        {waitingLine(since, since + seconds * 1000)}…
      </span>
      <span className="shrink-0 tabular-nums">{seconds} s</span>
    </p>
  );
}
