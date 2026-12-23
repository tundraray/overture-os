import { connectionPath, type Notice } from '@overture-os/contracts';

type ConnectionNotice = Extract<Notice, { kind: 'mcp_connection' }>;
export type ConnectionEvent = ConnectionNotice['event'];

/** Schedules the notice names; the rest go into it as a number. */
const NAMED_SCHEDULES = 3;
/** Characters of a schedule's name the notice shows; a longer one is cut with an ellipsis. */
const SCHEDULE_NAME_LENGTH = 40;

function shortName(name: string): string {
  const characters = Array.from(name);
  return characters.length > SCHEDULE_NAME_LENGTH
    ? `${characters.slice(0, SCHEDULE_NAME_LENGTH).join('')}…`
    : name;
}

/** The notice of a connection to `server` that ended or ends soon, with the `schedules` that may use the server. */
export function connectionNotice(
  server: string,
  event: ConnectionEvent,
  schedules: readonly string[],
): ConnectionNotice {
  const named = schedules.slice(0, NAMED_SCHEDULES);
  return {
    kind: 'mcp_connection',
    path: connectionPath(server),
    server,
    event,
    schedules: named.map(shortName),
    moreSchedules: schedules.length - named.length,
  };
}
