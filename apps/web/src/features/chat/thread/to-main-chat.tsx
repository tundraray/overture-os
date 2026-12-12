'use client';

import { useEffect, useState, type FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { ArrowLeft, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { Button } from '@/components/ui/button';
import {
  SELECTION_ACTION_CLASS,
  useSelectedFragment,
} from '@/features/chat/thread/selection-actions';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * "To main chat" (feed-widgets design-beside.md, Flow 2; UXRD FW-13, MC-14): text of the beside conversation's feed — a
 * selection or a whole answer — goes as the next message of the conversation on screen.
 */

/** How long the button shows "Sent" (IM-07). */
const SENT_MS = 2000;

type Transfer = 'idle' | 'pending' | 'sent' | 'failed';

/**
 * Sends through the main conversation's own store in the quiet mode of the cards' buttons: a busy agent puts the text
 * in the queue tray, and a refusal never returns it to the main composer. The store logs the refusal. Null while the
 * screen has no conversation yet (`/` before its first message): there is nothing to send to, so the action is hidden.
 */
function useSendToMain(): {
  transfer: Transfer;
  send: (text: string) => Promise<void>;
} | null {
  const { panel, feeds, announcer } = useShellServices();
  // The beside conversation stands in the panel of the conversation on screen.
  const threadId = useStore(panel, (state) => state.threadId);
  const [transfer, setTransfer] = useState<Transfer>('idle');

  useEffect(() => {
    if (transfer !== 'sent') return;
    const timer = setTimeout(() => setTransfer('idle'), SENT_MS);
    return () => clearTimeout(timer);
  }, [transfer]);

  if (threadId === null) return null;

  const send = async (text: string): Promise<void> => {
    setTransfer('pending');
    try {
      await feeds.forThread(threadId).send(text, { quiet: true });
    } catch {
      // Logged once by the store's command with the conversation's ids and the refusal's code.
      setTransfer('failed');
      return;
    }
    setTransfer('sent');
    announcer.getState().announce('announce.sentToMain');
  };

  return { transfer, send };
}

const ToMainLabel: FC<{ transfer: Transfer }> = ({ transfer }) => {
  const t = useTranslations('chat.aside');
  return transfer === 'sent' ? (
    <>
      <Check aria-hidden />
      {t('sent')}
    </>
  ) : (
    <>
      <ArrowLeft aria-hidden />
      {t('toMain')}
    </>
  );
};

/** A refusal (FW-13, MC-14): the line under the button; the same button tries again, the text stays out of the field. */
const ToMainFailure: FC<{ transfer: Transfer }> = ({ transfer }) => {
  const t = useTranslations('chat.aside');
  if (transfer !== 'failed') return null;
  return (
    <p className="text-destructive max-w-60 px-1 text-caption">
      {t('toMainFailed')}
    </p>
  );
};

/** A message's text parts: the whole answer "To main chat" sends, the text an edit starts from. */
export const messageTextOf = (s: AssistantState): string =>
  s.message.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n');

/** "To main chat" in the action bar of a beside conversation's answer, in place of "Ask aside" (FW-13): the whole answer. */
export const ToMainChatButton: FC = () => {
  const text = useAuiState(messageTextOf);
  const toMain = useSendToMain();

  if (toMain === null || text.trim() === '') return null;
  const { transfer, send } = toMain;

  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="ghost"
        size="sm"
        disabled={transfer === 'pending'}
        onClick={() => void send(text)}
      >
        <ToMainLabel transfer={transfer} />
      </Button>
      <ToMainFailure transfer={transfer} />
    </div>
  );
};

/**
 * "To main chat" of the selection actions (selection-actions.md, variant "Beside conversation"; FW-13): the selection
 * and the focus stay.
 */
export const ToMainSelectionAction: FC = () => {
  const { quote } = useSelectedFragment();
  const toMain = useSendToMain();
  if (toMain === null) return null;
  const { transfer, send } = toMain;
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        size="sm"
        className={SELECTION_ACTION_CLASS}
        // The panel is the pointer's path: Tab does not reach it (selection-actions.md, Accessibility).
        tabIndex={-1}
        disabled={transfer === 'pending'}
        // The selection stays where it is (UXRD Accessibility).
        onClick={() => void send(quote.text)}
      >
        <ToMainLabel transfer={transfer} />
      </Button>
      <ToMainFailure transfer={transfer} />
    </div>
  );
};
