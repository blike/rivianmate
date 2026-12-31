import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  ApiError,
  type AskMessage,
  type AskSettingsDto,
  type AskSourceDto,
  type AskStepDto,
  api,
} from '../../api/client';
import { LiveAnswer } from './liveAnswer';

/** A question and its answer. */
export interface AskTurn {
  question: string;
  answer: string;
  /** What was done to get there, in order. */
  trace: readonly AskStepDto[];
  /** How long the answer took. */
  seconds: number;
  sources: AskSourceDto[];
}

export interface Conversation {
  turns: readonly AskTurn[];
  /** The question being answered now. */
  asking: string | null;
  /** When it was asked (ms). */
  askedAt: number;
  /** The work on its answer, as it happens. */
  live: LiveAnswer | null;
  /** The last question, if it couldn't be answered. */
  failed: {
    question: string;
    error: string;
    stopped?: boolean;
    trace?: readonly AskStepDto[];
  } | null;
}

const EMPTY: Conversation = { turns: [], asking: null, askedAt: 0, live: null, failed: null };

/** As many past turns as the server takes with a question (20 messages). */
const MAX_PAST_TURNS = 9;
/** The longest message the server takes. */
const MAX_LENGTH = 8000;

/** The past turns, then the new question, as the server expects them. */
export function messagesFor(turns: readonly AskTurn[], question: string): AskMessage[] {
  return [
    ...turns.slice(-MAX_PAST_TURNS).flatMap((t): AskMessage[] => [
      { role: 'user', content: t.question },
      { role: 'assistant', content: t.answer.slice(0, MAX_LENGTH) },
    ]),
    { role: 'user', content: question },
  ];
}

export interface AskConversation extends Conversation {
  send: (question: string) => void;
  /** Gives up on the question being answered; it can be tried again. */
  stop: () => void;
  clear: () => void;
}

const keyOf = (vehicleId: string | undefined, settings: AskServer | undefined) =>
  `${vehicleId}|${settings?.baseUrl}|${settings?.includePersonal}`;

type AskServer = Pick<AskSettingsDto, 'baseUrl' | 'includePersonal'>;

/**
 * Conversations, kept while the app is open and nowhere else. Used above the
 * pages, so an answer still arrives after leaving the page. Each vehicle and
 * each model server has its own: what one server was told never goes to another.
 * So do conversations with places and names in them, which mustn't be sent
 * again once those are left out.
 */
export function useAskConversation(
  vehicleId: string | undefined,
  settings: AskServer | undefined,
): AskConversation {
  const queryClient = useQueryClient();
  const [all, setAll] = useState<Readonly<Record<string, Conversation>>>({});
  const running = useRef(new Map<string, AbortController>());
  const key = keyOf(vehicleId, settings);
  const current = all[key] ?? EMPTY;
  const update = (change: (c: Conversation) => Conversation, of = key) =>
    setAll((now) => ({ ...now, [of]: change(now[of] ?? EMPTY) }));

  const fail = async (question: string, err: unknown, trace: readonly AskStepDto[]) => {
    const failed = {
      question,
      trace,
      error: err instanceof Error ? err.message : 'Something went wrong',
    };
    let shownIn = key;
    if (err instanceof ApiError && err.status === 409) {
      // Changed elsewhere: the page moves on to the new settings' own
      // conversation, so that's where to say so.
      const now = await queryClient
        .fetchQuery({ queryKey: ['askSettings'], queryFn: api.askSettings, staleTime: 0 })
        .catch(() => undefined);
      if (now) shownIn = keyOf(vehicleId, now);
    }
    update((c) => ({ ...c, asking: null, live: null }));
    update((c) => ({ ...c, failed }), shownIn);
  };

  return {
    ...current,
    send: (question) => {
      if (!vehicleId || !settings || current.asking != null) return;
      const askedAt = Date.now();
      const live = new LiveAnswer();
      update((c) => ({ ...c, asking: question, askedAt, live, failed: null }));
      const { baseUrl, includePersonal } = settings;
      const controller = new AbortController();
      running.current.set(key, controller);
      const { signal } = controller;
      api
        .ask(
          vehicleId,
          messagesFor(current.turns, question),
          { baseUrl, includePersonal },
          signal,
          live.add,
        )
        .then(
          ({ answer, trace, sources }) => {
            const seconds = Math.round((Date.now() - askedAt) / 1000);
            update((c) => ({
              ...c,
              turns: [...c.turns, { question, answer, trace, seconds, sources }],
              asking: null,
              live: null,
              failed: null,
            }));
          },
          (err: unknown) => {
            const trace = live.get().steps;
            if (!signal.aborted) return fail(question, err, trace);
            const failed = { question, error: 'Stopped.', stopped: true, trace };
            update((c) => ({ ...c, asking: null, live: null, failed }));
          },
        );
    },
    stop: () => running.current.get(key)?.abort(),
    clear: () => update(() => EMPTY),
  };
}
