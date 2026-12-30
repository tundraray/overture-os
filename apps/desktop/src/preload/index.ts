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
  channel: 'session' | 'notificationClick' | 'uploadProgress',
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
  chooseProjectFolder: (projectId) => invoke('chooseProjectFolder', projectId),
  chooseProjectFile: (projectId) => invoke('chooseProjectFile', projectId),
  saveProjectSidebar: (projectId, change) =>
    invoke('saveProjectSidebar', projectId, change),
  onNotificationClick: (listener) => subscribe('notificationClick', listener),
  onSession: (listener) => subscribe('session', listener),
  onUploadProgress: (listener) => subscribe('uploadProgress', listener),
};

if (process.isMainFrame) contextBridge.exposeInMainWorld('desktop', desktop);
