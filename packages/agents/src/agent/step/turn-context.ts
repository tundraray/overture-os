/** Where the zone of a turn comes from (turn-context design-server.md KD-1). */
type ZoneSource = 'schedule' | 'employee' | 'system';

/** The turn context of a step: its block for the system text and the zone the message times are shown in. */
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

/**
 * The block of a step's system text with the date, the zone and the employee's name (KD-1, step-prompt-block.md):
 * no time of day, so it changes at midnight in the zone or with the zone or the name, never between the steps of
 * one day (NFR-03). The zone is the schedule's on a schedule's turn, else the employee's, else the server's, marked
 * so (AC-01.5, AC-01.6); the offset is the one at the start of the date.
 */
export function turnContextOf(input: {
  readonly now: Date;
  readonly scheduleZone: string | null;
  readonly employeeZone: string | null;
  readonly systemZone: string;
  readonly name: string;
}): TurnContext {
  const [timeZone, zoneSource]: [string, ZoneSource] =
    input.scheduleZone !== null
      ? [input.scheduleZone, 'schedule']
      : input.employeeZone !== null
        ? [input.employeeZone, 'employee']
        : [input.systemZone, 'system'];
  const today = Temporal.Instant.fromEpochMilliseconds(input.now.getTime())
    .toZonedDateTimeISO(timeZone)
    .startOfDay();
  const zone =
    zoneSource === 'system'
      ? `${timeZone}, UTC${today.offset}, the server's: the employee's time zone is unknown`
      : `${timeZone}, UTC${today.offset}`;
  const lines = [
    'Turn context:',
    `Today is ${WEEKDAYS[today.dayOfWeek - 1]}, ${today.toPlainDate().toString()}.`,
    `Time zone: ${zone}. Message times are in this time zone.`,
    ...(input.name === '' ? [] : [`The employee's name is ${input.name}.`]),
  ];
  return { block: lines.join('\n'), timeZone, zoneSource };
}

/** The line before the text of an employee's message: when it was sent, in the turn's zone (KD-1, AC-01.2). */
export function sentLine(sentAt: string, timeZone: string): string {
  const sent = Temporal.Instant.from(sentAt).toZonedDateTimeISO(timeZone);
  const hh = String(sent.hour).padStart(2, '0');
  const mm = String(sent.minute).padStart(2, '0');
  return `[Sent ${sent.toPlainDate().toString()} ${hh}:${mm}]`;
}

/** A `sentLine` and its line break at the start of a message text, as the model reads it. */
export const LEADING_SENT_LINE = /^\[Sent \d{4}-\d{2}-\d{2} \d{2}:\d{2}\]\n/;
