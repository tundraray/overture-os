const CHAT_PATH_PREFIX = '/chat/';
export const MESSAGE_PARAM = 'm';

export const threadPath = (threadId: string): string =>
  `${CHAT_PATH_PREFIX}${encodeURIComponent(threadId)}`;

export const messagePath = (threadId: string, seq: number): string =>
  `${threadPath(threadId)}?${MESSAGE_PARAM}=${seq}`;

/** The `seq` a message address names: a positive whole number only (history-organisation §Security); else null. */
export function messageSeqOf(params: URLSearchParams): number | null {
  const value = params.get(MESSAGE_PARAM);
  if (value === null || !/^[1-9]\d*$/.test(value)) return null;
  const seq = Number(value);
  return Number.isSafeInteger(seq) ? seq : null;
}

/** One non-empty segment between `prefix` and `suffix`, decoded; undefined when the path has none or more. */
export function singleSegment(
  pathname: string,
  prefix: string,
  suffix = '',
): string | undefined {
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix))
    return undefined;
  const segment = pathname.slice(
    prefix.length,
    pathname.length - suffix.length,
  );
  if (segment === '' || segment.includes('/')) return undefined;
  try {
    return decodeURIComponent(segment);
  } catch {
    // Malformed percent-encoding: keep the raw segment so the API answers 404 and the user sees "not found".
    return segment;
  }
}

/** The archive screen of the section "Chats" (history-organisation HO-07); no conversation has this id (uuids). */
export const ARCHIVE_PATH = `${CHAT_PATH_PREFIX}archive`;
export const NOTIFICATIONS_PATH = '/notifications';

export const threadIdOf = (pathname: string): string | undefined =>
  pathname === ARCHIVE_PATH
    ? undefined
    : singleSegment(pathname, CHAT_PATH_PREFIX);

export const PROJECTS_PATH = '/projects';
export const PROJECTS_PATH_PREFIX = `${PROJECTS_PATH}/`;
/** The page of a project; an unknown and a closed one show "not found" there. */
export const projectPath = (id: string): string =>
  `${PROJECTS_PATH_PREFIX}${encodeURIComponent(id)}`;

export const SPACE_PATH = '/space';
export const SPACE_PATH_PREFIX = `${SPACE_PATH}/`;
export const DOCUMENT_PATH_PREFIX = `${SPACE_PATH_PREFIX}documents/`;
export const documentPagePath = (id: number): string =>
  `${DOCUMENT_PATH_PREFIX}${id}`;
export const TRACKER_PATH = '/tasks';
export const TRACKER_PATH_PREFIX = `${TRACKER_PATH}/`;
export const trackerTaskPath = (id: string): string =>
  `${TRACKER_PATH_PREFIX}${encodeURIComponent(id)}`;

export const LIBRARY_PATH = '/library';
export const LIBRARY_PATH_PREFIX = `${LIBRARY_PATH}/`;
/** The library page of a record as opened from its offer, chip or details. */
export const recordPath = (id: string): string =>
  `${LIBRARY_PATH_PREFIX}${encodeURIComponent(id)}`;
