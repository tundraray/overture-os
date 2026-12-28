import { contextBridge, ipcRenderer } from 'electron';
import type { Desktop, DesktopActions, Reply } from '../shared/desktop';

async function invoke<T>(
  name: keyof DesktopActions,
  ...args: unknown[]
): Promise<T> {
  const reply: Reply<T> = await ipcRenderer.invoke(name, ...args);
  // Electron copies plain data between worlds but drops extra fields on Error.
  if (!reply.ok) throw reply.refusal ?? new Error(reply.message);
  return reply.value;
}

function subscribe<T extends unknown[]>(
  channel: 'session' | 'event' | 'agentEvent',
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
  cancelMcpConnect: (id) => invoke('cancelMcpConnect', id),
  currentUser: () => invoke('currentUser'),
  signIn: () => invoke('signIn'),
  cancelSignIn: () => invoke('cancelSignIn'),
  signOut: () => invoke('signOut'),
  copyText: (text) => invoke('copyText', text),
  copyMessageLink: (threadId, seq) => invoke('copyMessageLink', threadId, seq),
  openAnswerLink: (href, threadId) => invoke('openAnswerLink', href, threadId),
  copyThreadLink: (threadId) => invoke('copyThreadLink', threadId),
  uploadFile: (file) => invoke('uploadFile', file),
  listThreadFiles: (threadId) => invoke('listThreadFiles', threadId),
  readFileText: (fileId) => invoke('readFileText', fileId),
  revokeTool: (threadId, pair) => invoke('revokeTool', threadId, pair),
  getThreadDocuments: (threadId) => invoke('getThreadDocuments', threadId),
  getDocument: (documentId) => invoke('getDocument', documentId),
  getDocumentVersions: (documentId) =>
    invoke('getDocumentVersions', documentId),
  getDocumentVersion: (documentId, version) =>
    invoke('getDocumentVersion', documentId, version),
  saveDocument: (documentId, body) => invoke('saveDocument', documentId, body),
  revertDocument: (documentId, body) =>
    invoke('revertDocument', documentId, body),
  acceptDocumentProposal: (documentId, body) =>
    invoke('acceptDocumentProposal', documentId, body),
  rejectDocumentProposal: (documentId, body) =>
    invoke('rejectDocumentProposal', documentId, body),
  getAgentPage: (agentId, query) => invoke('getAgentPage', agentId, query),
  getInherited: (agentId, afterSeq) =>
    invoke('getInherited', agentId, afterSeq),
  getAgentTasks: (agentId) => invoke('getAgentTasks', agentId),
  getRun: (agentId) => invoke('getRun', agentId),
  sendAgentMessage: (agentId, text, sendKey) =>
    invoke('sendAgentMessage', agentId, text, sendKey),
  interruptAgent: (agentId) => invoke('interruptAgent', agentId),
  stopAgent: (agentId) => invoke('stopAgent', agentId),
  restartAgent: (agentId) => invoke('restartAgent', agentId),
  watchAgent: (agentId) => invoke('watchAgent', agentId),
  unwatchAgent: (agentId) => invoke('unwatchAgent', agentId),
  readFile: (fileId) => invoke('readFile', fileId),
  saveFile: (fileId) => invoke('saveFile', fileId),
  models: () => invoke('models'),
  listThreads: (query) => invoke('listThreads', query),
  createThread: () => invoke('createThread'),
  getThread: (threadId) => invoke('getThread', threadId),
  listPrompts: (query) => invoke('listPrompts', query),
  getThreadForks: (threadId) => invoke('getThreadForks', threadId),
  getThreadOutline: (threadId) => invoke('getThreadOutline', threadId),
  compactThread: (threadId) => invoke('compactThread', threadId),
  getThreadAgents: (threadId) => invoke('getThreadAgents', threadId),
  renameThread: (input) => invoke('renameThread', input),
  regenerateTitle: (threadId) => invoke('regenerateTitle', threadId),
  deleteThread: (threadId) => invoke('deleteThread', threadId),
  exportThread: (threadId, title, untitled) =>
    invoke('exportThread', threadId, title, untitled),
  importThread: (titleSuffix) => invoke('importThread', titleSuffix),
  listRecords: () => invoke('listRecords'),
  mentionOptions: (query) => invoke('mentionOptions', query),
  delayMessage: (id, message) => invoke('delayMessage', id, message),
  sendDelayed: (id, row) => invoke('sendDelayed', id, row),
  deleteDelayed: (id, row) => invoke('deleteDelayed', id, row),
  readBriefLearning: (deepAgentName) =>
    invoke('readBriefLearning', deepAgentName),
  markSeen: (threadId, throughSeq) => invoke('markSeen', threadId, throughSeq),
  markUnread: (threadId) => invoke('markUnread', threadId),
  markAllSeen: () => invoke('markAllSeen'),
  setNotificationLevel: (threadId, level) =>
    invoke('setNotificationLevel', threadId, level),
  createSection: (name) => invoke('createSection', name),
  renameSection: (sectionId, name) => invoke('renameSection', sectionId, name),
  deleteSection: (sectionId) => invoke('deleteSection', sectionId),
  orderSections: (sectionIds) => invoke('orderSections', sectionIds),
  placeThread: (threadId, place) => invoke('placeThread', threadId, place),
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
  retryThread: (threadId) => invoke('retryThread', threadId),
  decide: (decisionId, decision) => invoke('decide', decisionId, decision),
  getConversation: (threadId, query) =>
    invoke('getConversation', threadId, query),
  sendThreadMessage: (threadId, text, sendKey, fields) =>
    invoke('sendThreadMessage', threadId, { ...fields, text, sendKey }),
  watch: (threadId) => invoke('watch', threadId),
  unwatch: (threadId) => invoke('unwatch', threadId),
  onAgentEvent: (listener) => subscribe('agentEvent', listener),
  onSession: (listener) => subscribe('session', listener),
  onEvent: (listener) => subscribe('event', listener),
};

if (process.isMainFrame) contextBridge.exposeInMainWorld('desktop', desktop);
