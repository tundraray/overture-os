import { contextBridge, ipcRenderer } from 'electron';
import type { Desktop, DesktopActions, Reply } from '../shared/desktop';

async function invoke<T>(
  name: keyof DesktopActions,
  ...args: unknown[]
): Promise<T> {
  const reply: Reply<T> = await ipcRenderer.invoke(name, ...args);
  if (!reply.ok) throw new Error(reply.message);
  return reply.value;
}

function subscribe<T extends unknown[]>(
  channel: 'session' | 'event',
  listener: (...args: T) => void,
): () => void {
  const receive = (_event: unknown, ...args: T) => listener(...args);
  ipcRenderer.on(channel, receive);
  return () => {
    ipcRenderer.off(channel, receive);
  };
}

const desktop: Desktop = {
  currentUser: () => invoke('currentUser'),
  signIn: () => invoke('signIn'),
  cancelSignIn: () => invoke('cancelSignIn'),
  signOut: () => invoke('signOut'),
  copyText: (text) => invoke('copyText', text),
  copyMessageLink: (threadId, seq) => invoke('copyMessageLink', threadId, seq),
  uploadFile: (file) => invoke('uploadFile', file),
  readFile: (fileId) => invoke('readFile', fileId),
  saveFile: (fileId) => invoke('saveFile', fileId),
  models: () => invoke('models'),
  listThreads: (query) => invoke('listThreads', query),
  createThread: () => invoke('createThread'),
  getThread: (threadId) => invoke('getThread', threadId),
  searchConversations: (q, options) =>
    invoke('searchConversations', q, options),
  listArchive: (cursor) => invoke('listArchive', cursor),
  setThreadArchived: (threadId, archived) =>
    invoke('setThreadArchived', threadId, archived),
  forkThread: (threadId, body) => invoke('forkThread', threadId, body),
  starMessage: (threadId, seq) => invoke('starMessage', threadId, seq),
  unstarMessage: (threadId, seq) => invoke('unstarMessage', threadId, seq),
  setThreadModel: (threadId, choice) =>
    invoke('setThreadModel', threadId, choice),
  interruptThread: (threadId) => invoke('interruptThread', threadId),
  getConversation: (threadId, query) =>
    invoke('getConversation', threadId, query),
  sendThreadMessage: (threadId, text, sendKey, fields) =>
    invoke('sendThreadMessage', threadId, { ...fields, text, sendKey }),
  watch: (threadId) => invoke('watch', threadId),
  unwatch: () => invoke('unwatch'),
  onSession: (listener) => subscribe('session', listener),
  onEvent: (listener) => subscribe('event', listener),
};

contextBridge.exposeInMainWorld('desktop', desktop);
