'use client';

import type { McpClientLike, ParseResult } from '@openuidev/react-lang';
import { createContext, useContext } from 'react';

import type { CallLog } from './call-log';
import type { OpenPlugin } from './plugin-calls';

/**
 * A button's message to the conversation: the action's text and the program's context as JSON (`null` — none), and
 * the text that goes, built from both in one place, so the send card shows exactly what is sent.
 */
export type ChatMessage = {
  message: string;
  context: string | null;
  text: string;
};

/**
 * Sends a button's message to the conversation the host gives the screen: the tab's conversation, or a new one from
 * the app's page. Rejects when the message did not go.
 */
export type ToChat = (text: string) => Promise<void>;

/** Puts a text after the draft in the field of the host's conversation; nothing is sent. */
export type ToField = (text: string) => void;

/** What the components of one app screen share beyond the renderer: its call client, call log and parsed program. */
export type AppScreen = {
  /** null — the preview of a program being written, which makes no call. */
  client: McpClientLike | null;
  log: CallLog;
  /** The shipped plugin the app belongs to: its actions the buttons run; `null` — a personal app. */
  plugin: OpenPlugin | null;
  /** The program as the renderer last parsed it; `null` before the first parse. */
  program: ParseResult | null;
  /**
   * Sends a button's message; answers whether it was sent. One's own app sends at once and rejects on a refusal; a
   * colleague's waits for the send card's decision. null — nothing to send to: the preview, or a tab before its
   * conversation has an id.
   */
  send: ((message: ChatMessage) => Promise<boolean>) | null;
  /** «Fix in chat» of one's own app: puts a message about the app into the host's field; null — not offered. */
  fix: { appName: string; toField: ToField } | null;
  /** A message waits on the send card: the button that pressed it is free, and a new press replaces the card. */
  cardWaiting: boolean;
};

export const AppScreenContext = createContext<AppScreen | null>(null);

export function useAppScreen(): AppScreen {
  const screen = useContext(AppScreenContext);
  if (screen === null) {
    throw new Error('An app component is drawn outside an app screen');
  }

  return screen;
}
