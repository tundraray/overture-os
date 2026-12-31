'use client';

import { LoaderCircle } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import { COMMENT_TEXT_MAX_LENGTH } from '@overture-os/contracts';

import { Button, Textarea } from '../../../elements';
import { isFinePointer } from '../../../lib';

import type { SendRefusal } from './use-comments';

const FORM_BUTTON = 'max-md:h-9 touch:h-9';

function shownError(
  stale: boolean,
  refusal: SendRefusal | null,
): SendRefusal | null {
  if (stale) return 'textChanged';

  return refusal === 'textChanged' ? null : refusal;
}

/** The field of a comment or a reply: Enter sends, Shift+Enter starts a line; under a finger Enter starts a line too. */
export function CommentForm({
  label,
  quote,
  text,
  onText,
  stale = false,
  onSend,
  onCancel,
}: {
  label: string;
  /** The phrase a new comment is about. */
  quote?: ReactNode;
  text: string;
  onText: (text: string) => void;
  /** The phrase has to be selected again before the comment can go. */
  stale?: boolean;
  /** Answers why the text was not sent, or null; the form is taken away by its owner. */
  onSend: (text: string) => Promise<SendRefusal | null>;
  onCancel: () => void;
}) {
  const t = useTranslations('agents.documents.comments');
  const id = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<SendRefusal | null>(null);

  const error = shownError(stale, refusal);

  const trimmed = text.trim();
  const quoteId = `${id}-quote`;
  const errorId = `${id}-error`;

  // A form that opened, or came to another phrase, is typed into at once.
  useEffect(() => {
    if (!stale) fieldRef.current?.focus();
  }, [stale]);

  async function send(): Promise<void> {
    if (sending || stale || trimmed === '') return;

    setSending(true);
    setRefusal(null);
    setRefusal(await onSend(trimmed));
    setSending(false);
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && trimmed === '') {
      event.stopPropagation();
      onCancel();
    }
    if (event.key !== 'Enter' || event.shiftKey || !isFinePointer()) return;

    event.preventDefault();
    void send();
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {quote !== undefined && <div id={quoteId}>{quote}</div>}
      <Textarea
        ref={fieldRef}
        aria-label={label}
        aria-describedby={
          [
            ...(quote === undefined ? [] : [quoteId]),
            ...(error === null ? [] : [errorId]),
          ].join(' ') || undefined
        }
        aria-invalid={error !== null || undefined}
        rows={2}
        maxLength={COMMENT_TEXT_MAX_LENGTH}
        className="max-h-45 resize-none"
        value={text}
        disabled={sending}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {error !== null && (
        <p id={errorId} role="alert" className="text-destructive text-caption">
          {t(error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={FORM_BUTTON}
          disabled={sending}
          onClick={onCancel}
        >
          {t('cancel')}
        </Button>
        <Button
          type="submit"
          size="sm"
          className={FORM_BUTTON}
          disabled={trimmed === '' || stale}
          aria-busy={sending || undefined}
        >
          {sending && <LoaderCircle aria-hidden className="animate-spin" />}
          {t('send')}
        </Button>
      </div>
    </form>
  );
}
