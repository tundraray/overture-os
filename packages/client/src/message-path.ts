export const CHAT_PATH_PREFIX = '/chat/';
export const MESSAGE_PARAM = 'm';

export const threadPath = (threadId: string): string =>
  `${CHAT_PATH_PREFIX}${encodeURIComponent(threadId)}`;

export const messagePath = (threadId: string, seq: number): string =>
  `${threadPath(threadId)}?${MESSAGE_PARAM}=${seq}`;
