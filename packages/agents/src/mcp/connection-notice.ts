import { connectionPath, type Notice } from '@overture-os/contracts';

type ConnectionNotice = Extract<Notice, { kind: 'mcp_connection' }>;
export type ConnectionEvent = ConnectionNotice['event'];

/** Tasks the notice names; the rest go into it as a number. */
const NAMED_TASKS = 3;
/** Characters of a task's title the notice shows; a longer one is cut with an ellipsis. */
const TASK_TITLE_LENGTH = 40;

function shortTitle(title: string): string {
  const characters = Array.from(title);
  return characters.length > TASK_TITLE_LENGTH
    ? `${characters.slice(0, TASK_TITLE_LENGTH).join('')}…`
    : title;
}

/** The notice of a connection to `server` that ended or ends soon, with the titles of the `tasks` that may use the server. */
export function connectionNotice(
  server: string,
  event: ConnectionEvent,
  tasks: readonly string[],
): ConnectionNotice {
  const named = tasks.slice(0, NAMED_TASKS);
  return {
    kind: 'mcp_connection',
    path: connectionPath(server),
    server,
    event,
    tasks: named.map(shortTitle),
    moreTasks: tasks.length - named.length,
  };
}
