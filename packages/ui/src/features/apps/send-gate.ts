import { createStore, type StoreApi } from 'zustand/vanilla';

import type { ChatMessage, ToChat } from './app-screen-context';

/** A colleague's app's message waiting for the viewer's decision, and the answer its button waits for. */
export type PendingSend = {
  message: ChatMessage;
  /** ISO time of the press. */
  at: string;
  settle: (sent: boolean) => void;
};

export type SendGateState = {
  /** The one message waiting on this screen; held only here, never stored. */
  pending: PendingSend | null;
  /**
   * The screen's send: one's own app's message goes at once, and a refusal rejects. A colleague's app's message
   * waits for the send card, and the answer is whether it went; a new press settles the waiting one as not sent.
   */
  send: (message: ChatMessage, toChat: ToChat) => Promise<boolean>;
  /** Sends the waiting message; a refusal rejects and the message keeps waiting for another try. */
  confirm: (toChat: ToChat) => Promise<void>;
  /** Settles the waiting message as not sent. */
  decline: () => void;
};

export type SendGate = StoreApi<SendGateState>;

/** The send of one open version of an app; the conversation to send to is the host's at the moment of sending. */
export function createSendGate({ mine }: { mine: boolean }): SendGate {
  return createStore<SendGateState>()((set, get) => ({
    pending: null,
    send: async (message, toChat) => {
      if (mine) {
        await toChat(message.text);
        return true;
      }

      get().pending?.settle(false);
      return new Promise<boolean>((settle) =>
        set({ pending: { message, at: new Date().toISOString(), settle } }),
      );
    },
    confirm: async (toChat) => {
      const pending = get().pending;
      if (pending === null) return;

      await toChat(pending.message.text);
      if (get().pending === pending) set({ pending: null });

      pending.settle(true);
    },
    decline: () => {
      get().pending?.settle(false);
      set({ pending: null });
    },
  }));
}
