import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AskAsideAction, AskAsideSelection } from '@overture-os/ui';

export type AskAside = (
  seq: number,
  quote: string,
  opener: HTMLElement | null,
) => Promise<boolean>;

export function AnswerAside({
  ask,
  seq,
  text,
}: {
  ask: AskAside;
  seq: number;
  text: string;
}) {
  const [pending, setPending] = useState(false);
  return (
    <AskAsideAction
      text={text}
      pending={pending}
      ask={async (quote, opener) => {
        setPending(true);
        try {
          await ask(seq, quote, opener);
        } finally {
          setPending(false);
        }
      }}
    />
  );
}

export function SelectionAside({
  feed,
  ask,
}: {
  feed: RefObject<HTMLElement | null>;
  ask: AskAside;
}) {
  const [fragment, setFragment] = useState<{
    seq: number;
    text: string;
    top: number;
    left: number;
  }>();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    function hide() {
      setFragment(undefined);
    }
    function read() {
      const selection = document.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return hide();
      const range = selection.getRangeAt(0);
      const element = range.commonAncestorContainer;
      const answer = (
        element instanceof Element ? element : element.parentElement
      )?.closest<HTMLElement>('[data-answer-seq]');
      const text = selection.toString().trim();
      if (!answer || !feed.current?.contains(answer) || !text) return hide();
      const rect = range.getBoundingClientRect();
      setFragment({
        seq: Number(answer.dataset.answerSeq),
        text,
        top: Math.max(0, rect.top - 36),
        left: Math.max(4, Math.min(rect.left, window.innerWidth - 120)),
      });
    }
    document.addEventListener('selectionchange', read);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('selectionchange', read);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [feed]);
  if (!fragment) return null;
  return createPortal(
    <div
      className="fixed z-50 bg-background"
      style={{ top: fragment.top, left: fragment.left }}
    >
      <AskAsideSelection
        text={fragment.text}
        pending={pending}
        ask={async (text) => {
          setPending(true);
          try {
            if (await ask(fragment.seq, text, null))
              document.getSelection()?.removeAllRanges();
          } finally {
            setPending(false);
          }
        }}
      />
    </div>,
    document.body,
  );
}
