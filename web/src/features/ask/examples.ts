/** Questions the lookups can answer, by topic; also in the docs (ask-your-data.md). */
export const ASK_EXAMPLES: readonly {
  topic: string;
  questions: readonly string[];
  /** Only answerable with places and names included. */
  personal?: boolean;
}[] = [
  {
    topic: 'Drives',
    questions: [
      'How far did I drive last month?',
      'What were my five longest drives?',
      'Which drive mode do I use most?',
    ],
  },
  {
    topic: 'Places and people',
    personal: true,
    questions: [
      'Where do I drive most often?',
      'Where have I charged away from home?',
      'How far has each driver driven?',
    ],
  },
  {
    topic: 'Efficiency, weather and hills',
    questions: [
      'Which month was I most efficient?',
      'How does cold weather go with my efficiency?',
      'How do hills go with my efficiency?',
    ],
  },
  {
    topic: 'Charging and cost',
    questions: [
      'How much did I charge at home this month?',
      'What have I spent on charging, month by month?',
      'How much of my charging is away from home?',
    ],
  },
  {
    topic: 'Battery and range',
    questions: [
      'How much range do I have right now?',
      'Has my battery capacity changed?',
      'How much energy does it use while parked?',
    ],
  },
  {
    topic: 'Tires',
    questions: [
      'What are my tire pressures now?',
      'How have my tire pressures changed?',
      'Is one tire losing air faster than the others?',
    ],
  },
];
