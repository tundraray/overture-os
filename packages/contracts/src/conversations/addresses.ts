import { schedulePath } from './schedules';
import { DocumentIdSchema } from './threads';

/**
 * The addresses of a user's records. The only way they are built and read, by the API and the web; a schedule's is
 * built by `schedulePath`.
 */
export const CHAT_PATH_PREFIX = '/chat/';
export const threadPath = (threadId: string): string =>
  `${CHAT_PATH_PREFIX}${encodeURIComponent(threadId)}`;

/** The query parameter of a conversation's address that opens a sub-agent's tab. */
export const AGENT_PARAM = 'agent';
export const subAgentPath = (threadId: string, agentId: string): string =>
  `${threadPath(threadId)}?${AGENT_PARAM}=${encodeURIComponent(agentId)}`;

/** The query parameter of the assistant's conversation that opens one of its activities. */
export const ACTIVITY_PARAM = 'activity';
export const activityPath = (threadId: string, activityId: string): string =>
  `${threadPath(threadId)}?${ACTIVITY_PARAM}=${encodeURIComponent(activityId)}`;

export const TRACKER_PATH = '/tasks';
export const TRACKER_PATH_PREFIX = `${TRACKER_PATH}/`;
export const trackerTaskPath = (id: string): string =>
  `${TRACKER_PATH_PREFIX}${encodeURIComponent(id)}`;

export const SPACE_PATH = '/space';
export const SPACE_PATH_PREFIX = `${SPACE_PATH}/`;
export const DOCUMENT_PATH_PREFIX = `${SPACE_PATH_PREFIX}documents/`;
export const documentPagePath = (id: number): string =>
  `${DOCUMENT_PATH_PREFIX}${id}`;

/** The record an address names. */
export type PathTarget =
  | { readonly kind: 'chat'; readonly rootId: string }
  | {
      readonly kind: 'agent';
      readonly rootId: string;
      readonly agentId: string;
    }
  | { readonly kind: 'task' | 'schedule'; readonly id: string }
  | { readonly kind: 'document'; readonly id: number }
  | { readonly kind: 'activity'; readonly rootId: string; readonly id: string };

const IDS = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

/** The record an address names: exactly what one of the builders gives for its ids; `null` for any other text. */
export function parsePath(path: string): PathTarget | null {
  if (path.startsWith(DOCUMENT_PATH_PREFIX)) {
    const id = Number(path.slice(DOCUMENT_PATH_PREFIX.length));
    return DocumentIdSchema.safeParse(id).success &&
      path === documentPagePath(id)
      ? { kind: 'document', id }
      : null;
  }
  const [id, innerId] = path.match(IDS) ?? [];
  if (id === undefined) return null;
  if (innerId !== undefined)
    switch (path) {
      case subAgentPath(id, innerId):
        return { kind: 'agent', rootId: id, agentId: innerId };
      case activityPath(id, innerId):
        return { kind: 'activity', rootId: id, id: innerId };
      default:
        return null;
    }
  switch (path) {
    case threadPath(id):
      return { kind: 'chat', rootId: id };
    case trackerTaskPath(id):
      return { kind: 'task', id };
    case schedulePath(id):
      return { kind: 'schedule', id };
    default:
      return null;
  }
}
