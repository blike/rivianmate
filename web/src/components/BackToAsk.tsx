import { useLocation, useNavigate } from 'react-router-dom';
import { ASK_NAME } from '../features/ask/name';

/** Marks a link as leading out of a conversation, for BackToAsk on the page it opens. */
export const FROM_ASK = { fromAsk: true } as const;

/** The way back to the answer a drive or charge was opened from; nothing otherwise. */
export function BackToAsk() {
  const state = useLocation().state as Partial<typeof FROM_ASK> | null;
  const navigate = useNavigate();
  if (!state?.fromAsk) return null;
  return (
    <button
      type="button"
      className="mb-3 cursor-pointer text-sm text-(--accent) hover:underline"
      // Back, not a new visit, so it returns to the same place in the conversation.
      onClick={() => void navigate(-1)}
    >
      ← Back to {ASK_NAME}
    </button>
  );
}
