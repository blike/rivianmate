import type { KeyboardEvent, ReactNode, Ref } from 'react';
import { Tip } from '../../components/Tip';

/** Where a question is typed; its button stops the answer while one is on its way. */
export function Composer({
  ref,
  ...props
}: {
  ref: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  placeholder: string;
  children: ReactNode;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also picks a word while composing Japanese or Chinese.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    props.onSubmit();
  };
  return (
    <form
      className="sticky bottom-0 z-10 mt-auto bg-(--surface-0) pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
    >
      <div className="flex items-end gap-2 rounded-3xl border border-(--border) bg-(--surface-1) p-2 focus-within:border-(--text-muted)">
        <textarea
          ref={ref}
          aria-label="Your question"
          rows={1}
          maxLength={2000}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={props.placeholder}
          className="field-sizing-content max-h-48 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-3 py-1.5 text-base text-(--text-primary) outline-none placeholder:text-(--text-muted) sm:text-sm sm:leading-6"
        />
        {props.busy ? (
          <Tip key="stop" label="Stop">
            <button
              type="button"
              aria-label="Stop"
              className="btn-secondary flex size-9 shrink-0 items-center justify-center rounded-full p-0"
              onClick={props.onStop}
            >
              <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="currentColor">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            </button>
          </Tip>
        ) : (
          <Tip key="send" label="Send">
            <button
              type="submit"
              aria-label="Send"
              className="btn-primary size-9 shrink-0 rounded-full p-0"
              disabled={!props.value.trim()}
            >
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 19V5M6 11l6-6 6 6" />
              </svg>
            </button>
          </Tip>
        )}
      </div>
      <p className="mt-2 px-2 text-center text-xs text-(--text-muted)">{props.children}</p>
    </form>
  );
}
