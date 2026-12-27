import { z } from 'zod';
import type { ChatApi } from '@overture-os/client';
import {
  FileSummarySchema,
  type CurrentUser,
  type FileSummary,
  type LiveEvent,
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
  watch: (threadId: string) => Promise<void>;
  unwatch: () => Promise<void>;
};

export type Desktop = DesktopActions & {
  onSession(listener: (state: DesktopSession) => void): () => void;
  onEvent(listener: (threadId: string, event: LiveEvent) => void): () => void;
};

export type Reply<T> = { ok: true; value: T } | { ok: false; message: string };

declare global {
  interface Window {
    desktop: Desktop;
  }
}
