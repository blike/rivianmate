import { type RefObject, useCallback, useEffect, useRef } from 'react';

/**
 * Keeps the latest question and its answer in view as the answer grows, until
 * the question is at the top; from there the reader scrolls on at their own
 * pace. Scrolling up stops it, until the next question.
 */
export function useFollow(latest: RefObject<HTMLElement | null>) {
  const following = useRef(true);
  const last = useRef({ y: 0, height: 0 });

  /** Notices the reader scrolling up; also before each move, as scroll events come late. */
  const notice = useCallback(() => {
    const now = { y: window.scrollY, height: document.documentElement.scrollHeight };
    // A page that got shorter moves up by itself.
    if (now.y < last.current.y - 2 && now.height >= last.current.height) following.current = false;
    last.current = now;
  }, []);

  useEffect(() => {
    window.addEventListener('scroll', notice, { passive: true });
    return () => window.removeEventListener('scroll', notice);
  }, [notice]);

  const follow = useCallback(() => {
    notice();
    const question = latest.current;
    if (!following.current || !question) return;
    // As close to the top as it goes: just under the page's header.
    const highest = parseFloat(getComputedStyle(question).scrollMarginTop) || 0;
    if (question.getBoundingClientRect().top > highest + 1) {
      question.scrollIntoView({ block: 'start' });
      notice();
    }
  }, [latest, notice]);

  const start = useCallback(() => {
    notice();
    following.current = true;
    follow();
  }, [follow, notice]);

  return { start, follow };
}
