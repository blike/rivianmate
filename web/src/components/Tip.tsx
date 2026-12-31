import type { ReactNode } from 'react';

/**
 * Names an icon button at once on hover or keyboard focus, in the charts'
 * tooltip style; the browser's own takes a second. The button still needs its
 * aria-label, as this is only for the eye. Not shown on touch, where there's no hover.
 */
export function Tip(props: { label: string; children: ReactNode }) {
  return (
    <span className="group/tip relative inline-flex shrink-0">
      {props.children}
      <span
        aria-hidden
        className="pointer-events-none invisible absolute bottom-full left-1/2 z-20 mb-1.5 -translate-x-1/2 rounded-lg border border-(--border) bg-(--surface-2) px-2.5 py-1.5 text-xs whitespace-nowrap text-(--text-primary) shadow-lg group-hover/tip:visible group-has-focus-visible/tip:visible"
      >
        {props.label}
      </span>
    </span>
  );
}
