import { turnContextOf } from './turn-context';

// turn-context design-server.md KD-1, AC-01.1, AC-01.3, AC-01.5, AC-01.6, NFR-03: the block holds the date in the
// turn's zone with its weekday, the zone and its offset at the start of that date, and the name when there is one;
// the zone is the schedule's, else the employee's, else the server's, marked as such. Red if the date follows the
// server's zone, the server's zone is not marked, an empty name reaches the text or the offset is not the one at
// the start of the date.
describe('the turn context block', () => {
  const SERVER = 'Europe/Moscow';
  it.each<{
    name: string;
    now: string;
    scheduleZone: string | null;
    employeeZone: string | null;
    employee: string;
    timeZone: string;
    block: string;
  }>([
    {
      name: 'the employee zone is already in the next day',
      // 00:30 in Novosibirsk, still 20:30 of Monday in Moscow.
      now: '2026-11-30T17:30:00Z',
      scheduleZone: null,
      employeeZone: 'Asia/Novosibirsk',
      employee: 'Anna',
      timeZone: 'Asia/Novosibirsk',
      block: [
        'Turn context:',
        'Today is Tuesday, 2026-12-01.',
        'Time zone: Asia/Novosibirsk, UTC+07:00. Message times are in this time zone.',
        "The employee's name is Anna.",
      ].join('\n'),
    },
    {
      name: 'the employee zone is unknown',
      now: '2026-11-30T17:30:00Z',
      scheduleZone: null,
      employeeZone: null,
      employee: 'Anna',
      timeZone: SERVER,
      block: [
        'Turn context:',
        'Today is Monday, 2026-11-30.',
        "Time zone: Europe/Moscow, UTC+03:00, the server's: the employee's time zone is unknown. Message times are in this time zone.",
        "The employee's name is Anna.",
      ].join('\n'),
    },
    {
      name: 'the name is empty',
      now: '2026-11-30T17:30:00Z',
      scheduleZone: null,
      employeeZone: 'Asia/Novosibirsk',
      employee: '',
      timeZone: 'Asia/Novosibirsk',
      block: [
        'Turn context:',
        'Today is Tuesday, 2026-12-01.',
        'Time zone: Asia/Novosibirsk, UTC+07:00. Message times are in this time zone.',
      ].join('\n'),
    },
    {
      name: "a schedule's turn takes the schedule zone",
      now: '2026-11-30T17:30:00Z',
      scheduleZone: 'America/New_York',
      employeeZone: 'Asia/Novosibirsk',
      employee: 'Anna',
      timeZone: 'America/New_York',
      block: [
        'Turn context:',
        'Today is Monday, 2026-11-30.',
        'Time zone: America/New_York, UTC-05:00. Message times are in this time zone.',
        "The employee's name is Anna.",
      ].join('\n'),
    },
    {
      name: 'the clocks move forward later that day',
      // Noon of the day New York moves to summer time at 02:00: the offset at the start of the date is the winter one.
      now: '2026-03-08T16:00:00Z',
      scheduleZone: null,
      employeeZone: 'America/New_York',
      employee: 'Anna',
      timeZone: 'America/New_York',
      block: [
        'Turn context:',
        'Today is Sunday, 2026-03-08.',
        'Time zone: America/New_York, UTC-05:00. Message times are in this time zone.',
        "The employee's name is Anna.",
      ].join('\n'),
    },
  ])('$name', (row) => {
    const context = turnContextOf({
      now: new Date(row.now),
      scheduleZone: row.scheduleZone,
      employeeZone: row.employeeZone,
      systemZone: SERVER,
      name: row.employee,
    });
    expect(context.timeZone).toBe(row.timeZone);
    expect(context.block).toBe(row.block);
  });
});
