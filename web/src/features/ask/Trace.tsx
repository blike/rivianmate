import { type ReactNode, useEffect, useRef } from 'react';
import type { AskStepDto } from '../../api/client';
import type { RunningStep } from './liveAnswer';
import { cellText, fieldLabel } from './sources';

type Status = 'running' | 'done' | 'failed';

/** What was done to answer a question, a row to a step, each opening to its details. */
export function Trace(props: {
  steps: readonly AskStepDto[];
  running?: RunningStep;
  /** Since the question was asked; shown by the running step. */
  totalSeconds?: number;
}) {
  const { steps, running, totalSeconds } = props;
  return (
    <ol className="space-y-1.5 text-sm text-(--text-muted)">
      {steps.map((step, i) => (
        <li key={i}>
          <Step step={step} />
        </li>
      ))}
      {/* The same place it has once finished, so it stays put. */}
      {running && (
        <li key={steps.length}>
          <Step step={running} time={`${totalSeconds} s total`} />
        </li>
      )}
    </ol>
  );
}

/** The steps to an answer that's in, folded into one line. */
export function PastTrace(props: { steps: readonly AskStepDto[]; title: string }) {
  const { steps, title } = props;
  if (steps.length === 0) return null;
  const lookups = steps.filter((step) => step.type === 'lookup').length;
  return (
    <details className="group/trace mb-3 text-sm text-(--text-muted)">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-(--text-primary) [&::-webkit-details-marker]:hidden">
        {title}
        {lookups > 0 && ` · ${lookups} ${lookups === 1 ? 'lookup' : 'lookups'}`}
        <Chevron className="group-open/trace:rotate-90" />
      </summary>
      <div className="mt-3">
        <Trace steps={steps} />
      </div>
    </details>
  );
}

function Step(props: { step: AskStepDto | RunningStep; time?: string }) {
  const { step } = props;
  const ms = 'ms' in step ? step.ms : null;
  const time = ms == null ? props.time : `${(ms / 1000).toFixed(1)} s`;
  if (step.type === 'writing' || step.type === 'working') {
    const title = step.type === 'writing' ? 'Writing the answer' : 'Working';
    return <Row status="running" title={title} time={time} />;
  }
  if (step.type === 'thinking') {
    const running = ms == null;
    return (
      <Row
        status={running ? 'running' : 'done'}
        title={running ? 'Thinking' : 'Thought'}
        time={time}
        open={running}
      >
        <Thoughts text={step.text} running={running} />
      </Row>
    );
  }
  const error = 'error' in step ? step.error : null;
  const status = ms == null ? 'running' : error ? 'failed' : 'done';
  const verb = { running: 'Looking up', done: 'Looked up', failed: 'Couldn’t look up' }[status];
  const asked = Object.entries(step.args).filter(([, value]) => value != null);
  return (
    <Row status={status} title={`${verb} ${step.label}`} time={time}>
      {(asked.length > 0 || error) && (
        <>
          {asked.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
              {asked.map(([key, value]) => (
                <div key={key} className="contents">
                  <dt>{fieldLabel(key)}</dt>
                  <dd className="wrap-anywhere text-(--text-secondary)">
                    {typeof value === 'object' ? JSON.stringify(value) : cellText(value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {error && <p className="mt-1 wrap-anywhere text-(--status-critical)">{error}</p>}
        </>
      )}
    </Row>
  );
}

/** The model's thinking as plain text, kept at its end while it grows. */
function Thoughts(props: { text: string; running: boolean }) {
  const { text, running } = props;
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (running && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [text, running]);
  return (
    <p
      ref={box}
      className={`overflow-y-auto wrap-anywhere whitespace-pre-wrap ${running ? 'max-h-40' : 'max-h-80'}`}
    >
      {text}
    </p>
  );
}

function Row(props: {
  status: Status;
  title: string;
  time?: string;
  open?: boolean;
  children?: ReactNode;
}) {
  const { status, title, time, open = false, children } = props;
  const line = (
    <>
      <StatusIcon status={status} />
      <span className="min-w-0 wrap-anywhere">{title}</span>
      {time && <span className="shrink-0 text-xs tabular-nums">{time}</span>}
    </>
  );
  if (!children) return <div className="flex items-center gap-2">{line}</div>;
  return (
    <details open={open} className="group/step">
      <summary className="flex cursor-pointer list-none items-center gap-2 hover:text-(--text-primary) [&::-webkit-details-marker]:hidden">
        {line}
        <Chevron className="group-open/step:rotate-90" />
      </summary>
      <div className="mt-1.5 mb-2 ml-[0.4375rem] border-l border-(--border) pl-[1.0625rem] text-xs leading-relaxed">
        {children}
      </div>
    </details>
  );
}

function Chevron(props: { className: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={`size-3 shrink-0 transition-transform motion-reduce:transition-none ${props.className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </svg>
  );
}

function StatusIcon(props: { status: Status }) {
  const { status } = props;
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={`size-3.5 shrink-0 ${status === 'running' ? 'text-(--accent) motion-safe:animate-spin' : ''} ${status === 'failed' ? 'text-(--status-critical)' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {status === 'running' && <path d="M8 1.75A6.25 6.25 0 1 1 1.75 8" />}
      {status === 'done' && (
        <path d="M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5M5.5 8.25l1.75 1.75 3.25-3.75" />
      )}
      {status === 'failed' && (
        <path d="M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5M8 5v3.5M8 10.9h.01" />
      )}
    </svg>
  );
}
