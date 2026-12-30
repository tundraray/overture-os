/** Where the zone of a turn comes from (turn-context design-server.md KD-1). */
type ZoneSource = 'schedule' | 'user' | 'system';

/** The turn context of a step: the text of its section and the zone the message times are shown in. */
export interface TurnContext {
  readonly block: string;
  readonly timeZone: string;
  readonly zoneSource: ZoneSource;
}

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

/** The zone of a turn: the schedule's on a schedule's turn, else the user's, else the server's. */
export function turnZoneOf(input: {
  readonly scheduleZone: string | null;
  readonly userZone: string | null;
  readonly systemZone: string;
}): { readonly timeZone: string; readonly zoneSource: ZoneSource } {
  if (input.scheduleZone !== null)
    return { timeZone: input.scheduleZone, zoneSource: 'schedule' };
  if (input.userZone !== null)
    return { timeZone: input.userZone, zoneSource: 'user' };
  return { timeZone: input.systemZone, zoneSource: 'system' };
}

/**
 * The section of the state with the date, the zone and the user's name (KD-1, step-prompt-block.md):
 * no time of day, so it changes at midnight in the zone or with the zone or the name, never between the steps of
 * one day (NFR-03). The zone is the schedule's on a schedule's turn, else the user's, else the server's, marked
 * so (AC-01.5, AC-01.6); the offset is the one at the start of the date.
 */
export function turnContextOf(input: {
  readonly now: Date;
  readonly scheduleZone: string | null;
  readonly userZone: string | null;
  readonly systemZone: string;
  readonly name: string;
}): TurnContext {
  const { timeZone, zoneSource } = turnZoneOf(input);
  const today = Temporal.Instant.fromEpochMilliseconds(input.now.getTime())
    .toZonedDateTimeISO(timeZone)
    .startOfDay();
  const zone =
    zoneSource === 'system'
      ? `${timeZone}, UTC${today.offset}, the server's: the user's time zone is unknown`
      : `${timeZone}, UTC${today.offset}`;
  const lines = [
    'Turn context:',
    `Today is ${WEEKDAYS[today.dayOfWeek - 1]}, ${today.toPlainDate().toString()}.`,
    `Time zone: ${zone}. Message times from here on are in this time zone.`,
    ...(input.name === '' ? [] : [`The user's name is ${input.name}.`]),
  ];
  return { block: lines.join('\n'), timeZone, zoneSource };
}

/** The line before the text of a user's message: when it was sent, in the turn's zone (KD-1, AC-01.2). */
export function sentLine(sentAt: string, timeZone: string): string {
  const sent = Temporal.Instant.from(sentAt).toZonedDateTimeISO(timeZone);
  const hh = String(sent.hour).padStart(2, '0');
  const mm = String(sent.minute).padStart(2, '0');
  return `[Sent ${sent.toPlainDate().toString()} ${hh}:${mm}]`;
}

/** A `sentLine` and its line break at the start of a message text, as the model reads it. */
export const LEADING_SENT_LINE = /^\[Sent \d{4}-\d{2}-\d{2} \d{2}:\d{2}\]\n/;
