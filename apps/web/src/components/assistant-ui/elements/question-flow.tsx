/*
 * The question flow of the assistant-ui catalogue (registry item `elements-question-flow`), adapted from its Tool UI original
 * (`question-flow`, https://github.com/assistant-ui/tool-ui) to question-card.md. The form owns the answers, so the element's
 * self-committing selection and its receipt are not used: the outcome stands on the call's row in the feed.
 *
 * MIT License
 *
 * Copyright (c) 2025 AgentbaseAI Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
'use client';

import { cn } from '@overture-os/ui';
import { useRef, type KeyboardEvent } from 'react';
import { CheckIcon } from 'lucide-react';

/**
 * A step chip: a passed step with or without an answer, the current one, or one not reached yet — which no chip
 * opens.
 */
type FlowStepState = 'answered' | 'unanswered' | 'current' | 'future';

export type FlowStep = {
  /** The short label on the chip. */
  readonly label: string;
  /** The chip's accessible name: the label, the step's place and its state. */
  readonly name: string;
  readonly state: FlowStepState;
};

const CHIP: Record<FlowStepState, string> = {
  answered: 'text-foreground hover:bg-state-hover',
  unanswered: 'text-muted-foreground hover:bg-state-hover',
  current: 'bg-state-active text-foreground',
  future: 'cursor-not-allowed text-subtle-foreground',
};

/**
 * The progress of a form of several steps (question-card.md, part 6): a 2 px line along the top edge filled up to the
 * current step, then the step chips in a row — a `tablist`, one Tab stop, ←/→ move between the chips that open — and
 * «{N} / {M}» on the right. It stays pinned to the top while the body scrolls. Below 480 px only the line stays, at the
 * body's top edge, over the body's 8 px top padding (sticky keeps inside the padding, so `top` moves up with the
 * margin): the step's heading carries the counter (question-card.md, «Ширина < 480 px»).
 */
export function QuestionFlow({
  steps,
  current,
  listLabel,
  onOpen,
}: {
  steps: readonly FlowStep[];
  current: number;
  /** The tablist's name, «Шаги». */
  listLabel: string;
  onOpen: (index: number) => void;
}) {
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  const open = (index: number) => steps[index]?.state !== 'future';

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const from = chips.current.findIndex(
      (chip) => chip === document.activeElement,
    );
    const step = event.key === 'ArrowRight' ? 1 : -1;
    for (
      let index = from + step;
      index >= 0 && index < steps.length;
      index += step
    ) {
      if (!open(index)) continue;
      chips.current[index]?.focus();
      return;
    }
  };

  return (
    <div className="bg-approval-subtle sticky top-0 z-10 flex flex-col gap-2 pb-1 max-[30rem]:pb-0 max-[30rem]:first:-top-2 max-[30rem]:first:-mt-2">
      <div aria-hidden className="bg-approval-border h-0.5 w-full">
        <div
          className="bg-muted-foreground h-full"
          style={{ width: `${((current + 1) / steps.length) * 100}%` }}
        />
      </div>
      <div className="flex min-w-0 items-center gap-2 max-[30rem]:hidden">
        <div
          role="tablist"
          aria-label={listLabel}
          onKeyDown={onKeyDown}
          className="flex min-w-0 flex-1 flex-wrap gap-1"
        >
          {steps.map((step, index) => (
            <button
              key={index}
              ref={(element) => {
                chips.current[index] = element;
              }}
              type="button"
              role="tab"
              aria-selected={step.state === 'current'}
              aria-disabled={step.state === 'future' || undefined}
              aria-label={step.name}
              tabIndex={step.state === 'current' ? 0 : -1}
              title={step.label}
              onClick={() => {
                if (open(index) && step.state !== 'current') onOpen(index);
              }}
              className={cn(
                'focus-visible:ring-ring flex h-6 max-w-40 min-w-0 items-center gap-1 rounded-md px-2 text-caption font-medium outline-none focus-visible:ring-2',
                CHIP[step.state],
              )}
            >
              {step.state === 'answered' && (
                <CheckIcon aria-hidden className="size-3 shrink-0" />
              )}
              <span className="truncate">{step.label}</span>
            </button>
          ))}
        </div>
        <span
          aria-hidden
          className="text-muted-foreground shrink-0 text-caption tabular-nums"
        >
          {current + 1} / {steps.length}
        </span>
      </div>
    </div>
  );
}
