import { type ReactNode, type Ref, useEffect, useSyncExternalStore } from 'react';
import { AskIcon } from '../../components/AppIcons';
import { AnswerActions } from './AnswerActions';
import type { AskTurn } from './conversation';
import type { LiveAnswer } from './liveAnswer';
import { PastTrace, Trace } from './Trace';
import { Waiting, useSecondsSince } from './Waiting';

/**
 * A question at the right, and what came of it at the left. Its scroll margin
 * keeps it clear of the page's header.
 */
export function Exchange({
  ref,
  question,
  children,
}: {
  ref?: Ref<HTMLElement>;
  question: string;
  children: ReactNode;
}) {
  return (
    <article ref={ref} className="scroll-mt-20 lg:scroll-mt-26">
      <div className="flex justify-end">
        <h2 className="max-w-[85%] rounded-3xl rounded-br-md bg-(--surface-2) px-4 py-2.5 text-sm leading-relaxed font-normal wrap-anywhere whitespace-pre-wrap sm:max-w-[75%]">
          <span className="sr-only">You asked: </span>
          {question}
        </h2>
      </div>
      <div className="mt-5 flex gap-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full border border-(--border) bg-(--surface-1) text-(--text-primary) [&_svg]:size-5"
        >
          <AskIcon bar="var(--accent)" />
        </span>
        <div className="min-w-0 flex-1 pt-1">{children}</div>
      </div>
    </article>
  );
}

/** The work on an answer while it goes on. */
export function Working(props: { live: LiveAnswer; since: number; onGrow: () => void }) {
  const { live, since, onGrow } = props;
  const now = useSyncExternalStore(live.subscribe, live.get, live.get);
  const seconds = useSecondsSince(since);
  useEffect(() => onGrow(), [now, onGrow]);
  const started = now.steps.length > 0 || now.running != null;
  return (
    <>
      {/* Said once: a screen reader hears the answer, not every word that led to it. */}
      <span role="status" className="sr-only">
        Looking that up…
      </span>
      <div aria-live="off">
        {started ? (
          <Trace
            steps={now.steps}
            running={now.running ?? { type: 'working' }}
            totalSeconds={seconds}
          />
        ) : (
          <Waiting since={since} seconds={seconds} />
        )}
      </div>
    </>
  );
}

export function Answer(props: { turn: AskTurn }) {
  const { answer, trace, seconds, sources } = props.turn;
  return (
    <>
      <PastTrace steps={trace} title={`Worked for ${seconds} s`} />
      {/* Shown as plain text, so nothing a model writes can load or link anywhere. */}
      <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">{answer}</p>
      <AnswerActions answer={answer} sources={sources} />
    </>
  );
}
