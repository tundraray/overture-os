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
  channel: 'session' | 'notificationClick' | 'uploadProgress' | 'cli',
  listener: (...args: T) => void,
): () => void {
  const receive = (_event: unknown, ...args: T) => listener(...args);
  ipcRenderer.on(channel, receive);

  return () => {
    ipcRenderer.off(channel, receive);
  };
}

const desktop: Desktop = {
  setUnsavedChangesPrompt: (prompt) =>
    invoke('setUnsavedChangesPrompt', prompt),
  beginMcpConnect: (target) => invoke('beginMcpConnect', target),
  cancelMcpConnect: (target) => invoke('cancelMcpConnect', target),
  currentUser: () => invoke('currentUser'),
  signIn: () => invoke('signIn'),
  cancelSignIn: () => invoke('cancelSignIn'),
  signOut: () => invoke('signOut'),
  openInBrowser: (target) => invoke('openInBrowser', target),
  focusWindow: () => invoke('focusWindow'),
  showNotification: (notification) => invoke('showNotification', notification),
  closeNotification: (key) => invoke('closeNotification', key),
  setAttention: (attention) => invoke('setAttention', attention),
  readProject: (projectId) => invoke('readProject', projectId),
  chooseFolder: () => invoke('chooseFolder'),
  chooseProjectFolder: (projectId) => invoke('chooseProjectFolder', projectId),
  chooseProjectFile: (projectId) => invoke('chooseProjectFile', projectId),
  saveProjectSidebar: (projectId, change) =>
    invoke('saveProjectSidebar', projectId, change),
  cliState: (executor) => invoke('cliState', executor),
  checkCli: (executor) => invoke('checkCli', executor),
  preparePlace: (placeId, source, files) =>
    invoke('preparePlace', placeId, source, files),
  placeOf: (placeId) => invoke('placeOf', placeId),
  openCli: (conversation) => invoke('openCli', conversation),
  sendCli: (conversation, message) => invoke('sendCli', conversation, message),
  interruptCli: (conversationId) => invoke('interruptCli', conversationId),
  compactCli: (conversation) => invoke('compactCli', conversation),
  decideCli: (conversationId, requestId, answer) =>
    invoke('decideCli', conversationId, requestId, answer),
  chooseCli: (conversation, choice) =>
    invoke('chooseCli', conversation, choice),
  sendHeldCli: (conversationId, messageId) =>
    invoke('sendHeldCli', conversationId, messageId),
  deleteHeldCli: (conversationId, messageId) =>
    invoke('deleteHeldCli', conversationId, messageId),
  onCliChange: (listener) => subscribe('cli', listener),
  onNotificationClick: (listener) => subscribe('notificationClick', listener),
  onSession: (listener) => subscribe('session', listener),
  onUploadProgress: (listener) => subscribe('uploadProgress', listener),
};

if (process.isMainFrame) contextBridge.exposeInMainWorld('desktop', desktop);
