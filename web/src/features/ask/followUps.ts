import type { AskSourceDto } from '../../api/client';

/** What to ask next, by the lookup an answer came from (its label on the server). */
const FOLLOW_UPS: Readonly<Record<string, readonly string[]>> = {
  'Drive totals': [
    'How does that compare with the period before?',
    'Break that down by month',
    'How did the weather go with that?',
  ],
  Drives: ['Which of those was the most efficient?', 'What do they add up to?'],
  'Charging totals': [
    'How much of that was at home?',
    'Break that down by month',
    'How does that compare with the period before?',
  ],
  'Latest status': ['How have my tire pressures changed lately?', 'How far did I drive this week?'],
  'Battery capacity': ['How has my efficiency changed over the same time?'],
  'Tire pressure': [
    'Is one tire losing air faster than the others?',
    'How did the weather go with that?',
  ],
  'Parked energy': ['What used the most of that?', 'How does that compare with the period before?'],
};

const MOST = 3;

/** Follow-ups to offer under an answer, leaving out what was already asked. */
export function followUpsFor(
  sources: readonly AskSourceDto[],
  asked: readonly string[],
): readonly string[] {
  const all = sources.flatMap((source) => FOLLOW_UPS[source.label] ?? []);
  return [...new Set(all)].filter((question) => !asked.includes(question)).slice(0, MOST);
}
