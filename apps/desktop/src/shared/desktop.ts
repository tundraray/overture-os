import { z } from 'zod';
import type {
  ChatApi,
  McpConnectTarget,
  ThreadRefusal,
} from '@overture-os/client';
import {
  FileSummarySchema,
  type CurrentUser,
  type FileSummary,
  type LiveEvent,
  type RecordSummary,
  type ThreadSummary,
} from '@overture-os/contracts';

export const FileUploadSchema = z.object({
  name: FileSummarySchema.shape.name,
  type: z.string(),
  bytes: z.instanceof(ArrayBuffer),
});

export const UnsavedChangesPromptSchema = z.object({
  title: z.string(),
  message: z.string(),
  stay: z.string(),
  leave: z.string(),
});

export type DesktopSession =
  | { status: 'signed-in'; user: CurrentUser }
  | { status: 'signed-out' }
  | { status: 'reconnecting' };

export type DesktopActions = Omit<ChatApi, 'getAgentTasks' | 'getRun'> & {
  setUnsavedChangesPrompt: (
    prompt: z.infer<typeof UnsavedChangesPromptSchema>,
  ) => Promise<void>;
  beginMcpConnect: (
    target: McpConnectTarget,
  ) => Promise<'connected' | 'failed' | 'cancelled'>;
  cancelMcpConnect: (decisionId: string) => Promise<void>;
  currentUser: () => Promise<CurrentUser | null>;
  signIn: () => Promise<CurrentUser | null>;
  cancelSignIn: () => Promise<void>;
  signOut: () => Promise<void>;
  uploadFile: (file: z.infer<typeof FileUploadSchema>) => Promise<FileSummary>;
  readFileText: (fileId: string) => Promise<string>;
  readFile: (fileId: string) => Promise<ArrayBuffer>;
  saveFile: (fileId: string) => Promise<void>;
  copyText: (text: string) => Promise<void>;
  copyMessageLink: (threadId: string, seq: number) => Promise<void>;
  openAnswerLink: (
    href: string,
    threadId: string,
  ) => Promise<{ threadId: string; seq?: number } | null>;
  copyThreadLink: (threadId: string) => Promise<void>;
  exportThread: (
    threadId: string,
    title: string | null,
    untitled: string,
  ) => Promise<void>;
  importThread: (titleSuffix: string) => Promise<ThreadSummary | null>;
  readBriefLearning: (deepAgentName: string) => Promise<boolean>;
  listRecords: () => Promise<RecordSummary[]>;
  watch: (threadId: string | null) => Promise<void>;
  watchAgent: (agentId: string) => Promise<void>;
  unwatchAgent: (agentId: string) => Promise<void>;
  unwatch: (threadId: string | null) => Promise<void>;
};

export type Desktop = DesktopActions & {
  onAgentEvent(
    listener: (agentId: string, event: LiveEvent) => void,
  ): () => void;
  onSession(listener: (state: DesktopSession) => void): () => void;
  onEvent(
    listener: (threadId: string | null, event: LiveEvent) => void,
  ): () => void;
};

export type Reply<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; refusal?: ThreadRefusal };

declare global {
  interface Window {
    desktop: Desktop;
  }
}
