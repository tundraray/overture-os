'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  formFields,
  type Form,
  type FormViolationKind,
} from '@overture-os/contracts';
import { isApiRequestError } from '@/lib/api/api-request';
import { stepIds, type StepViolation } from './form-draft';
import type { StepPlace } from './form-steps';

/** In a form of several steps a picked option of a one-answer step leads on by itself after this pause. */
const AUTO_ADVANCE_MS = 180;

/** Why the last send failed: the server refused values it could bind to fields, or anything else. */
type Refusal = 'fields' | 'other' | null;

/**
 * Which step of a form card shows and how the card got there (question-card.md, «Смена шага»): the shown and the
 * farthest reached step, the side the step came in from, which fields show their errors, what the server refused, the
 * card's polite phrase and where the focus goes after the next render.
 */
export function useFormSteps(form: Form, violations: readonly StepViolation[]) {
  const t = useTranslations('agents.question');
  const stepCount = form.steps.length;
  const reviewIndex = stepCount >= 2 ? stepCount : null;
  const total = stepCount + (reviewIndex === null ? 0 : 1);

  const [current, setCurrent] = useState(0);
  const [reached, setReached] = useState(0);
  /** «Edit» on «Review» led here: «Next» goes back to «Review». */
  const [backToReview, setBackToReview] = useState(false);
  /** Fields whose errors show: left after a first input, or checked by a press of the step's main button. */
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  /** What the server refused, by id, until the field changes. */
  const [refused, setRefused] = useState<
    Readonly<Record<string, FormViolationKind>>
  >({});
  const [refusal, setRefusal] = useState<Refusal>(null);
  /** The side the shown step came in from; null once it stands (and for the first step). */
  const [direction, setDirection] = useState<'forward' | 'back' | null>(null);
  /** The card's polite phrase: the step it went to, or the errors of a press; `seq` makes a repeat a new one. */
  const [spoken, setSpoken] = useState<{ seq: number; text: string } | null>(
    null,
  );
  /** Where the focus goes after this render: the new step, or the first field with an error. */
  const pendingFocus = useRef<'step' | 'invalid' | null>(null);
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (advance.current !== null) clearTimeout(advance.current);
    },
    [],
  );

  const isReview = current === reviewIndex;
  const step = isReview ? undefined : form.steps[current];
  const lastStep = reviewIndex === null;
  /** The step after this one: «Review» again after «Edit», else the next. */
  const following = backToReview ? (reviewIndex ?? current) : current + 1;

  const speak = (text: string): void =>
    setSpoken((was) => ({ seq: (was?.seq ?? 0) + 1, text }));

  const headingOf = (index: number): string => {
    const target = form.steps[index];
    if (target === undefined) return t('reviewHeading');
    return target.kind === 'choice' ? target.question : target.title;
  };

  /** Another step: it comes in from the side of travel, takes the focus and is announced. */
  const goTo = (index: number, opts?: { toReview?: boolean }): void => {
    if (index !== current) {
      setDirection(index > current ? 'forward' : 'back');
      pendingFocus.current = 'step';
      speak(
        t('stepAnnounce', {
          number: index + 1,
          total,
          heading: headingOf(index),
        }),
      );
    }
    setCurrent(index);
    setReached((was) => Math.max(was, index));
    setBackToReview(opts?.toReview ?? false);
  };

  /** Shows the errors of a step's fields, announces their count and puts the focus into the first wrong one. */
  const showStep = (index: number): void => {
    const target = form.steps[index];
    if (target === undefined) return;
    setShown((was) => new Set([...was, ...stepIds(target)]));
    pendingFocus.current = 'invalid';
    const wrong = new Set(
      violations
        .filter((violation) => violation.step === index)
        .map((violation) => violation.id),
    );
    if (wrong.size > 0) speak(t('fixFields', { count: wrong.size }));
  };

  /** A 400 with violations: the card goes to the step of the first refused field and shows them there. */
  const refuseWith = (error: unknown): void => {
    const found =
      isApiRequestError(error) && error.violations !== undefined
        ? error.violations
        : [];
    const fields = formFields(form);
    const bound = found.filter((violation) =>
      fields.some((field) => field.id === violation.id),
    );
    if (bound.length === 0 || bound.length !== found.length) {
      setRefusal(found.length > 0 ? 'other' : null);
    } else setRefusal('fields');
    if (bound.length === 0) return;
    setRefused(
      Object.fromEntries(
        bound.map((violation) => [violation.id, violation.kind]),
      ),
    );
    const at = form.steps.findIndex((candidate) =>
      stepIds(candidate).includes(bound[0].id),
    );
    if (at === -1) return;
    goTo(at);
    pendingFocus.current = 'invalid';
  };

  return {
    current,
    reached,
    reviewIndex,
    total,
    isReview,
    step,
    lastStep,
    /** The main button sends: on «Review», or on the only step. */
    sends: isReview || lastStep,
    /** The counter the step's heading carries below 480 px, in a form of several steps. */
    place:
      reviewIndex === null
        ? null
        : ({ number: current + 1, total } satisfies StepPlace),
    direction,
    shown,
    refused,
    refusal,
    spoken,
    /** Where the focus goes now, once: read after the render that asked for it. */
    takePendingFocus: (): 'step' | 'invalid' | null => {
      const want = pendingFocus.current;
      pendingFocus.current = null;
      return want;
    },
    goTo,
    showStep,
    refuseWith,
    /** The step's own press of «Next»: its errors show, or the card goes on. */
    next: (): void => {
      if (step !== undefined && violations.some((v) => v.step === current)) {
        showStep(current);
        return;
      }
      goTo(following);
    },
    back: (): void => {
      if (current > 0) goTo(current - 1);
    },
    /** A picked option of a one-answer step leads on after a pause; the last step waits for its press. */
    picked: (): void => {
      if (lastStep) return;
      if (advance.current !== null) clearTimeout(advance.current);
      advance.current = setTimeout(() => {
        advance.current = null;
        goTo(following);
      }, AUTO_ADVANCE_MS);
    },
    /** The step stands: its entry animation ended. */
    settled: (): void => setDirection(null),
    /** A field changed: its server refusal goes, and its errors show from when it is left. */
    fieldChanged: (id: string): void => {
      setEdited((was) => new Set([...was, id]));
      setRefused((was) =>
        Object.fromEntries(Object.entries(was).filter(([key]) => key !== id)),
      );
    },
    fieldLeft: (id: string): void => {
      if (edited.has(id)) setShown((was) => new Set([...was, id]));
    },
    /** A new send or a changed draft clears what the last send was refused for. */
    clearRefusal: (): void => setRefusal(null),
    clearRefused: (): void => {
      setRefused({});
      setRefusal(null);
    },
  };
}

export type FormSteps = ReturnType<typeof useFormSteps>;
