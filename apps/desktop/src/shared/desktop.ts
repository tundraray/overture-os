import { z } from 'zod';
import type { ChatApi, ThreadRefusal } from '@overture-os/client';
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

export type DesktopSession =
  | { status: 'signed-in'; user: CurrentUser }
  | { status: 'signed-out' }
  | { status: 'reconnecting' };

type RecordName = Pick<RecordSummary, 'id' | 'name' | 'builtinKey'> & {
  plugin: Pick<NonNullable<RecordSummary['plugin']>, 'name'> | null;
};

export type DesktopActions = ChatApi & {
  currentUser: () => Promise<CurrentUser | null>;
  signIn: () => Promise<CurrentUser | null>;
  cancelSignIn: () => Promise<void>;
  signOut: () => Promise<void>;
  uploadFile: (file: z.infer<typeof FileUploadSchema>) => Promise<FileSummary>;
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
  readRecordNames: () => Promise<RecordName[]>;
  watch: (threadId: string | null) => Promise<void>;
  unwatch: (threadId: string | null) => Promise<void>;
};

export type Desktop = DesktopActions & {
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
