import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAskSettings } from '../../api/hooks';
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
export function AskPage(props: { conversation: AskConversation }) {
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
      {/* Takes in the page's own top padding, so it doesn't move at all as the page scrolls. */}
      <div className="sticky top-0 z-10 mb-6 border-b border-(--hairline) bg-(--surface-0) py-3 lg:-mt-8 lg:pt-8 [&>header]:mb-0">
        <PageHeader
          title={ASK_NAME}
          action={
            (turns.length > 0 || failed) && (
              <button
                type="button"
                className="btn-secondary"
                disabled={asking != null}
                onClick={clear}
              >
                New conversation
              </button>
            )
          }
        />
      </div>

      {fresh && (
        <div className="my-auto pb-8">
          <h2 className="text-center text-xl font-semibold">What would you like to know?</h2>
          <p className="mt-2 text-center text-sm text-(--text-secondary)">
            Ask anything about your vehicle’s data, with any dates you like, and follow up on the
            answers.
          </p>
          <Examples personal={settings.includePersonal} onChoose={submit} />
        </div>
      )}

      {/* One list, so a question stays in place as its answer comes in. */}
      <div aria-live="polite" className={fresh ? undefined : 'space-y-10 pb-8'}>
        {turns.map((turn, i) => (
          <Exchange
            key={i}
            ref={i === lastTurn && !asking && !failed ? latest : undefined}
            question={turn.question}
          >
            <Answer turn={turn} />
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
