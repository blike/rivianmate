import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAskSettings } from '../../api/hooks';
import { PageHeader } from '../../components/PageHeader';
import { AskSources } from './AskSources';
import type { AskConversation } from './conversation';
import { Waiting } from './Waiting';
import { ASK_EXAMPLES } from './examples';
import { ASK_NAME } from './name';

const settingsLink = '/settings?section=ask';

/** Questions about the vehicle's data, and their answers. */
export function AskPage(props: { conversation: AskConversation }) {
  const { data: settings, isPending, isError } = useAskSettings();
  const { turns, asking, askedAt, failed, send, clear } = props.conversation;
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (turns.length > 0 || asking) end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns.length, asking]);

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
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also picks a word while composing Japanese or Chinese.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit(draft);
  };

  /** Nothing asked yet: the question comes first, then ideas for one. */
  const fresh = turns.length === 0 && !asking && !failed;

  return (
    <div className="max-w-3xl">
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

      {fresh && (
        <p className="text-sm text-(--text-secondary)">
          Ask anything about your vehicle’s data, with any dates you like, and follow up on the
          answers.
        </p>
      )}

      <div aria-live="polite" className="space-y-6">
        {turns.map((turn, i) => (
          <article key={i}>
            <Question text={turn.question} />
            <div className="card p-5">
              {/* Shown as plain text, so nothing a model writes can load or link anywhere. */}
              <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
                {turn.answer}
              </p>
              <AskSources sources={turn.sources} />
            </div>
          </article>
        ))}
        {asking && (
          <article>
            <Question text={asking} />
            <Waiting since={askedAt} />
          </article>
        )}
      </div>

      {failed && (
        <article className="mt-6">
          <Question text={failed.question} />
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-(--status-critical)">
              {failed.error}
            </p>
            <button type="button" className="btn-secondary" onClick={() => submit(failed.question)}>
              Try again
            </button>
          </div>
        </article>
      )}

      <form
        className={fresh ? 'card mt-4 p-4 sm:p-5' : 'mt-6'}
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={box}
            aria-label="Your question"
            rows={fresh ? 3 : 2}
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={fresh ? 'What would you like to know?' : 'Ask a follow-up question'}
            className="min-w-0 flex-1 resize-y rounded-lg border border-(--border) bg-(--surface-0) px-3 py-2.5 text-base text-(--text-primary) outline-none placeholder:text-(--text-muted) focus:border-(--text-muted) sm:text-sm"
          />
          <button type="submit" className="btn-primary" disabled={!draft.trim() || asking != null}>
            Ask
          </button>
        </div>
        <p className="mt-2 text-xs text-(--text-muted)">
          Answers come from {settings.model} and can be wrong; check “Data used”. This conversation
          and those figures are sent to {hostOf(settings.baseUrl)}. Conversations aren’t saved.{' '}
          {settings.includePersonal
            ? 'Places and names are included.'
            : 'Places and names are left out.'}{' '}
          <Link to={settingsLink} className="text-(--accent) hover:underline">
            Change
          </Link>
        </p>
      </form>
      <div ref={end} />

      {fresh && (
        <div className="mt-8">
          <h2 className="text-sm font-medium">Or try one of these</h2>
          <Examples personal={settings.includePersonal} onChoose={submit} />
        </div>
      )}
    </div>
  );
}

/** What can be asked, by topic; buttons when there's a model to ask. */
function Examples(props: { personal: boolean; onChoose?: (question: string) => void }) {
  const { onChoose } = props;
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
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

function Question(props: { text: string }) {
  return (
    <h2 className="mb-2 text-sm font-medium wrap-anywhere whitespace-pre-wrap">{props.text}</h2>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'the server in Settings';
  }
}
