import type { Toolkit } from '@assistant-ui/react';
import type { ComponentType, FC, ReactNode, Ref } from 'react';

import type { SeedTarget } from '@overture-os/client';
import type { ConversationTraining } from '@overture-os/contracts';

import type { BlockEditor } from '../../documents/block-editor';

import type { FeedWidgets } from './feed-widgets';

export type CommentTextProps = {
  editor: BlockEditor;
  textVersion: number | string;
  blocked: string | null;
  children: ReactNode;
};

export type DocumentComments = {
  count: number;
  wrapText: (
    props: CommentTextProps,
    openList: (() => void) | null,
  ) => ReactNode;
  list: (
    handTo: string | null,
    onQuote: () => void,
    onCancel: () => void,
  ) => ReactNode;
};

export type CommentOptions = {
  documentId: number;
  enabled: boolean;
  liveThreadId: string | null;
  updatedAt: string | undefined;
  onTextChanged: () => void;
};

/** What a document draws of the chat: the shell gives it, the chat stands above the documents. */
export type DocumentParts = {
  Markdown: ComponentType<{ text: string }>;
  CodeHeader: ComponentType<{
    language: string | undefined;
    readCode: () => string | undefined;
  }>;
  useCommentsUI: (options: CommentOptions) => DocumentComments;
};

export type TrainerFooterProps = {
  training: NonNullable<ConversationTraining>;
  /** The conversation's `composerSeed` target: the model picker stands only where the user writes. */
  target: SeedTarget | undefined;
  composer: ReactNode;
};

export type TrainingLineProps = { testRun: boolean };

export type TrainingBlockProps = {
  id: string;
  /** The agent's name, for the start window's title. */
  name: string;
  selfLearning: boolean | null;
};

export type SelfLearningFieldProps = {
  /** The flag of the saved record. */
  checked: boolean;
  /** Saves the record with the flag flipped; a refusal is already logged by the caller's `recordAction`. */
  onSave: (checked: boolean) => Promise<void>;
  /** The memory screen of the deep agent; `null` where the page has its own entry to it. */
  memoryHref: string | null;
};

export type AdminSidebarNavProps = {
  /** The right is not known yet: skeleton rows stand in place of the sections. */
  loading: boolean;
  /** "Back to chat", the drawer's first stop. */
  backRef?: Ref<HTMLAnchorElement>;
  /** A pick in the mobile drawer: the drawer closes and leaves the focus to the picked screen's `h1`. */
  onMobilePick: () => void;
};

/**
 * What the shell gets from the app beside the sections' screens: the admin panel's menu, whose sections only Web has.
 */
export type ShellSections = {
  /** Sidebar: the admin panel's sections in place of the conversation list. */
  AdminSidebarNav: ComponentType<AdminSidebarNavProps>;
};

/**
 * What one area renders of another that may not import it: the feed widget registry, the views of the trainings and
 * what documents draw of the chat, filled by the shell (`features/shell/shell-slots.tsx`), and what the app gives.
 */
export type ShellSlots = ShellSections & {
  /** Chat: the footer of a trainer's conversation around its composer. */
  TrainerFooter: ComponentType<TrainerFooterProps>;
  /** Chat: the line in place of the composer under a training's past-task replay or a test run. */
  TrainingLine: ComponentType<TrainingLineProps>;
  /** Library: an agent's trainings on its page and in its editor. */
  TrainingBlock: ComponentType<TrainingBlockProps>;
  /** Library: the self-learning switch of a deep agent's editor. */
  SelfLearningField: ComponentType<SelfLearningFieldProps>;
  /** Documents: the chat's Markdown and comments. */
  document: DocumentParts;
  /** Chat: the feed widget registry, part and decision kind to its views — chat's, training's, apps', tracker's. */
  feedWidgets: FeedWidgets;
  /** Chat: the feed's `data-*` parts for assistant-ui, derived once from `feedWidgets`. */
  feedParts: {
    data: {
      by_name: Record<string, FC<{ name: string; data: unknown }>>;
    };
  };
  /** Chat: the views of tool calls by tool name as assistant-ui's `Toolkit`, derived once from `feedWidgets`. */
  feedTools: Toolkit;
};
