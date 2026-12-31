import type { AskStepDto, AskStreamEvent } from '../../api/client';

/** What's being done now. */
export type RunningStep =
  | { type: 'thinking'; text: string }
  | { type: 'lookup'; label: string; args: Record<string, unknown> }
  | { type: 'writing' }
  /** Between steps: the model is reading what it got, and says nothing yet. */
  | { type: 'working' };

export interface LiveSnapshot {
  steps: readonly AskStepDto[];
  running: RunningStep | null;
}

/**
 * The work on an answer as it happens. Kept out of the conversation's state,
 * which the whole app renders from: only what shows it has to keep up.
 */
export class LiveAnswer {
  private now: LiveSnapshot = { steps: [], running: null };
  private readonly listeners = new Set<() => void>();

  readonly get = () => this.now;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly add = (event: AskStreamEvent) => {
    this.now = next(this.now, event);
    for (const listener of this.listeners) listener();
  };
}

function next({ steps, running }: LiveSnapshot, event: AskStreamEvent): LiveSnapshot {
  switch (event.type) {
    case 'thinking': {
      const before = running?.type === 'thinking' ? running.text : '';
      return { steps, running: { type: 'thinking', text: before + event.text } };
    }
    case 'lookup':
    case 'writing':
      return { steps, running: event };
    case 'step':
      return { steps: [...steps, event.step], running: null };
    default:
      return { steps, running };
  }
}
