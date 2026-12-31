import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAskSettings } from '../../api/hooks';
import { AskIcon } from '../../components/AppIcons';
import { PageHeader } from '../../components/PageHeader';
import { Composer } from './Composer';
import type { AskConversation } from './conversation';
import { Answer, Exchange, Working } from './Exchange';
import { PastTrace } from './Trace';
import { ASK_EXAMPLES } from './examples';
import { followUpsFor } from './followUps';
import { ASK_NAME } from './name';
import { useFollow } from './useFollow';

const settingsLink = '/settings?section=ask';

/** Questions about the vehicle's data, and their answers. */
export function AskPage(props: { vehicleId: string; conversation: AskConversation }) {
  const { data: settings, isPending, isError } = useAskSettings();
  const { turns, asking, askedAt, live, failed, send, stop, clear } = props.conversation;
  const [draft, setDraft] = useState('');
  const latest = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const { start, follow } = useFollow(latest);

  // A new question starts at the foot, and rises as its answer comes in.
  useEffect(() => {
    if (asking) start();
  }, [asking, start]);
  useEffect(() => follow(), [turns.length, follow]);

  if (isPending) return <PageHeader title={ASK_NAME} />;
  if (isError && !settings) {
    return (
      <>
        <PageHeader title={ASK_NAME} />
        <p role="alert" className="text-sm text-(--status-critical)">
          Couldn’t load the settings for this page.
        </p>
      </>
    );
  }
  if (!settings?.enabled) {
    return (
      <>
        <PageHeader title={ASK_NAME} />
        <p className="text-sm text-(--text-secondary)">
          This is off.{' '}
          <Link to={settingsLink} className="text-(--accent) hover:underline">
            Choose a model in Settings
          </Link>{' '}
          to ask questions about your vehicle’s data, such as:
        </p>
        <Examples personal={settings?.includePersonal ?? false} />
      </>
    );
  }

  const submit = (text: string) => {
    const question = text.trim();
    if (!question || asking) return;
    setDraft('');
    send(question);
    // The example or button just used goes away; typing can carry on.
    box.current?.focus();
  };

  /** Nothing asked yet: ideas for a question fill the page. */
  const fresh = turns.length === 0 && !asking && !failed;
  const lastTurn = turns.length - 1;
  const followUps =
    asking || failed || lastTurn < 0
      ? []
      : followUpsFor(
          turns[lastTurn]!.sources,
          turns.map((t) => t.question),
        );

  return (
    <div data-fill-page className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
      {fresh ? (
        <div className="auth-enter my-auto py-4">
          <div className="relative flex flex-col items-center text-center">
            <div aria-hidden className="ask-glow" />
            <span
              aria-hidden
              className="relative flex size-16 items-center justify-center rounded-2xl border border-(--border) bg-(--surface-1) text-(--text-primary) shadow-lg [&_svg]:size-10"
            >
              <AskIcon bar="var(--accent)" />
            </span>
            <h1 className="eyebrow relative mt-5">{ASK_NAME}</h1>
            <p className="relative mt-2 text-3xl leading-tight font-semibold tracking-[-0.02em] text-balance sm:text-[2.75rem]">
              What would you like to know?
            </p>
            <p className="relative mt-3 max-w-md text-sm text-balance text-(--text-secondary) sm:text-base">
              Explore your drives, charging, battery and more. Ask in your own words, then follow
              up.
            </p>
          </div>
          <Examples personal={settings.includePersonal} onChoose={submit} />
        </div>
      ) : (
        // One slim line, to leave the screen to the conversation. It takes in the
        // page's own top padding, so it doesn't move at all as the page scrolls.
        <header className="sticky top-0 z-10 mb-5 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-(--hairline) bg-(--surface-0) lg:-mt-8">
          <h1 className="truncate text-sm font-semibold">{ASK_NAME}</h1>
          <button
            type="button"
            className="btn-secondary shrink-0 px-2.5 py-1 text-xs"
            disabled={asking != null}
            onClick={clear}
          >
            New conversation
          </button>
        </header>
      )}

      {/* One list, so a question stays in place as its answer comes in. */}
      <div aria-live="polite" className={fresh ? undefined : 'space-y-10 pb-8'}>
        {turns.map((turn, i) => (
          <Exchange
            key={i}
            ref={i === lastTurn && !asking && !failed ? latest : undefined}
            question={turn.question}
          >
            <Answer vehicleId={props.vehicleId} turn={turn} index={i} />
          </Exchange>
        ))}
        {asking && (
          <Exchange key={turns.length} ref={latest} question={asking}>
            {live && <Working live={live} since={askedAt} onGrow={follow} />}
          </Exchange>
        )}
        {failed && (
          <Exchange key={turns.length} ref={latest} question={failed.question}>
            <PastTrace steps={failed.trace ?? []} title="Work so far" />
            <div className="flex flex-wrap items-center gap-3">
              <p
                role="alert"
                className={`text-sm ${failed.stopped ? 'text-(--text-muted)' : 'text-(--status-critical)'}`}
              >
                {failed.error}
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => submit(failed.question)}
              >
                Try again
              </button>
            </div>
          </Exchange>
        )}
      </div>

      {followUps.length > 0 && (
        <ul aria-label="Follow-up questions" className="flex flex-wrap gap-2 pb-6 pl-11">
          {followUps.map((question) => (
            <li key={question}>
              <button
                type="button"
                className="cursor-pointer rounded-2xl border border-(--border) px-3 py-1.5 text-left text-sm text-(--text-secondary) transition-colors hover:border-(--text-muted) hover:text-(--text-primary)"
                onClick={() => submit(question)}
              >
                {question}
              </button>
            </li>
          ))}
        </ul>
      )}

      <Composer
        ref={box}
        value={draft}
        onChange={setDraft}
        onSubmit={() => submit(draft)}
        onStop={() => {
          stop();
          // The button pressed goes away.
          box.current?.focus();
        }}
        busy={asking != null}
        placeholder={fresh ? 'Ask about your vehicle' : 'Ask a follow-up question'}
      >
        Using {settings.model} on {hostOf(settings.baseUrl)} · Places and names{' '}
        {settings.includePersonal ? 'on' : 'off'} ·{' '}
        <Link to={settingsLink} className="text-(--accent) hover:underline">
          Settings
        </Link>
      </Composer>
    </div>
  );
}

/** What can be asked, by topic; buttons when there's a model to ask. */
function Examples(props: { personal: boolean; onChoose?: (question: string) => void }) {
  const { onChoose } = props;
  return (
    <div className="mt-6 grid gap-3 sm:grid-cols-2">
      {ASK_EXAMPLES.filter((e) => props.personal || !e.personal).map(({ topic, questions }) => (
        <section key={topic} className="card p-4">
          <h3 className="mb-2 text-sm font-medium">{topic}</h3>
          <ul className="space-y-1 text-sm text-(--text-secondary)">
            {questions.map((question) => (
              <li key={question}>
                {onChoose ? (
                  <button
                    type="button"
                    className="w-full cursor-pointer py-1 text-left hover:text-(--accent)"
                    onClick={() => onChoose(question)}
                  >
                    {question}
                  </button>
                ) : (
                  question
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'the server in Settings';
  }
}
