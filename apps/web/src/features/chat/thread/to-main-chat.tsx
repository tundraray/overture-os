'use client';

import { useEffect, useState, type FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { Button } from '@/components/ui/button';
import {
  SELECTION_ACTION_CLASS,
  type SelectionAction,
} from '@/features/chat/thread/selection-actions';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * "To main chat" (improvements design-web.md KD-7, Flow 1; UXRD IM-07, MC-7): text of the side chat's feed — a
 * selection or a whole answer — goes as the next message of the conversation the side chat was asked from.
 */

/** How long the button shows "Sent" (IM-07). */
const SENT_MS = 2000;

type Transfer = 'idle' | 'pending' | 'sent' | 'failed';

/**
 * Sends through the main conversation's own store in the quiet mode of the cards' buttons: a busy agent puts the text
 * in the queue tray, and a refusal never returns it to the main composer. The store logs the refusal.
 */
function useSendToMain(): {
  transfer: Transfer;
  send: (text: string) => Promise<boolean>;
} {
  const { panel, feeds, announcer } = useShellServices();
  // The side chat stands in the panel of the conversation it was asked from.
  const threadId = useStore(panel, (state) => state.threadId);
  const [transfer, setTransfer] = useState<Transfer>('idle');

  useEffect(() => {
    if (transfer !== 'sent') return;
    const timer = setTimeout(() => setTransfer('idle'), SENT_MS);
    return () => clearTimeout(timer);
  }, [transfer]);

  const send = async (text: string): Promise<boolean> => {
    if (threadId === null) return false;
    setTransfer('pending');
    try {
      await feeds.forThread(threadId).send(text, undefined, { quiet: true });
    } catch {
      // Logged once by the store's command with the conversation's ids and the refusal's code.
      setTransfer('failed');
      return false;
    }
    setTransfer('sent');
    announcer.getState().announce('announce.sentToMain');
    return true;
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
    t('toMain')
  );
};

/** A message's text parts: the whole answer "To main chat" sends, the text an edit starts from. */
export const messageTextOf = (s: AssistantState): string =>
  s.message.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n');

/**
 * "To main chat" in the action bar of a side chat's answer: the keyboard's way (UXRD Accessibility); a refusal is a
 * notice, the popover is not there.
 */
export const ToMainChatButton: FC = () => {
  const t = useTranslations('chat.aside');
  const text = useAuiState(messageTextOf);
  const { transfer, send } = useSendToMain();

  if (text.trim() === '') return null;

  const sendAnswer = async (): Promise<void> => {
    if (!(await send(text))) toast.error(t('toMainFailed'));
  };

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={transfer === 'pending'}
      onClick={() => void sendAnswer()}
    >
      <ToMainLabel transfer={transfer} />
    </Button>
  );
};

/**
 * The selection actions of the side chat (DS selection-actions, variant "Side chat"; IM-07): one button, the selection
 * stays; a refusal is the MC-7 line under the button.
 */
export const ToMainSelectionAction: SelectionAction = ({ text }) => {
  const t = useTranslations('chat.aside');
  const { transfer, send } = useSendToMain();
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        size="sm"
        className={SELECTION_ACTION_CLASS}
        disabled={transfer === 'pending'}
        // The selection and the focus stay where they are (UXRD Accessibility).
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void send(text)}
      >
        <ToMainLabel transfer={transfer} />
      </Button>
      {transfer === 'failed' && (
        <p className="text-destructive max-w-60 px-1 text-xs leading-4">
          {t('toMainFailed')}
        </p>
      )}
    </div>
  );
};
