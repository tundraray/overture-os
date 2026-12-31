/*
 * The option list of the assistant-ui catalogue (registry item `elements-option-list`), adapted from its Tool UI original
 * (`option-list`, https://github.com/assistant-ui/tool-ui) to question-card.md. The form owns the answers, so the element's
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

import { useId, useState, type ReactNode } from 'react';

import { cn } from '../lib';

import { Checkbox } from './checkbox';
import { KeyPlate } from './key-plate';
import { RadioGroup, RadioGroupItem } from './radio-group';

type OptionListOption = {
  readonly label: string;
  readonly description?: string;
};

/**
 * The last row, "Other": its control, its label and the field of the own answer in the same row; below 480 px the
 * field stands under the row, and only while "Other" is chosen or the field holds text.
 */
type OptionListOther = {
  readonly label: string;
  readonly chosen: boolean;
  /** The field holds text. */
  readonly filled: boolean;
  readonly onChosenChange: (chosen: boolean) => void;
  readonly field: ReactNode;
};

/** The radio value of "Other"; an option's value is its index, so no label can collide with it. */
const OTHER = 'other';
const optionValue = (index: number): string => `o${index}`;

const chosenValue = (index: number): string | null =>
  index === -1 ? null : optionValue(index);

const ROW =
  'flex min-w-0 items-start gap-3 rounded-md px-3 py-2 text-ui touch:min-h-10';

const PICKABLE =
  'cursor-pointer hover:bg-state-hover has-data-checked:bg-state-active';

const LOCKED = 'cursor-not-allowed text-subtle-foreground';

/** The number plaque of a row: only under a precise pointer and from 768 px (question-card.md, parts 15 and «Узкий экран»). */
function RowKey({ number }: { number: number }) {
  return (
    <KeyPlate className="mt-px hidden md:pointer-fine:flex">{number}</KeyPlate>
  );
}

/**
 * The options of a question (question-card.md, parts 9 and 10): a row across the whole width per option — the number
 * plaque, a radio or a checkbox, the label and its description — and "Other" with its field last. One answer is a
 * radio group (one Tab stop, arrows pick); several are checkboxes, and at `maxSelected` the unchosen rows are locked.
 */
export function OptionList({
  options,
  multiple,
  selected,
  onSelectedChange,
  maxSelected,
  other,
  disabled,
}: {
  options: readonly OptionListOption[];
  multiple: boolean;
  /** The chosen labels. */
  selected: readonly string[];
  onSelectedChange: (labels: string[]) => void;
  /** With `multiple`: how many rows may be chosen, "Other" included. */
  maxSelected?: number;
  other?: OptionListOther;
  disabled?: boolean;
}) {
  const id = useId();
  const describedBy = (index: number) => `${id}-d${index}`;
  /** The row just picked flashes its fill once (question-card.md, «Вариант выбран»); «Other» is the row after the options. */
  const [flash, setFlash] = useState<number | null>(null);

  const flashOf = (index: number) => ({
    className: flash === index ? 'animate-option-flash' : undefined,
    onAnimationEnd: () => setFlash(null),
  });

  const chosenCount = selected.length + (other?.chosen === true ? 1 : 0);

  const full =
    multiple && maxSelected !== undefined && chosenCount >= maxSelected;

  const text = (option: OptionListOption, index: number) => (
    <span className="flex min-w-0 flex-col">
      <span className="font-medium break-words">{option.label}</span>
      {option.description !== undefined && (
        <span
          id={describedBy(index)}
          className={cn(
            'text-body break-words',
            !full || selected.includes(option.label)
              ? 'text-muted-foreground'
              : 'text-subtle-foreground',
          )}
        >
          {option.description}
        </span>
      )}
    </span>
  );

  const otherRow = (control: ReactNode, locked: boolean) =>
    other !== undefined && (
      <div
        onAnimationEnd={flashOf(options.length).onAnimationEnd}
        className={cn(
          'flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 rounded-md px-3 py-1 max-[30rem]:py-0',
          other.chosen && 'bg-state-active',
          flashOf(options.length).className,
        )}
      >
        {/* Below 480 px the row is as tall as an option's: 8 px above and under the label, 40 px under a finger. */}
        <label
          className={cn(
            'flex shrink-0 items-center gap-3 py-1 touch:min-h-10 max-[30rem]:py-2',
            locked ? LOCKED : 'cursor-pointer',
          )}
        >
          <RowKey number={options.length + 1} />
          {control}
          <span className="font-medium">{other.label}</span>
        </label>
        <div
          className={cn(
            'min-w-0 flex-1 max-[30rem]:basis-full max-[30rem]:pb-2',
            !other.chosen && !other.filled && 'max-[30rem]:hidden',
          )}
        >
          {other.field}
        </div>
      </div>
    );

  if (multiple) {
    const toggle = (label: string, checked: boolean): void => {
      if (checked) {
        setFlash(options.findIndex((option) => option.label === label));
      }

      onSelectedChange(
        checked
          ? [...selected, label]
          : selected.filter((chosen) => chosen !== label),
      );
    };

    const otherLocked = full && other?.chosen !== true;
    return (
      <div className="flex min-w-0 flex-col gap-0.5">
        {options.map((option, index) => {
          const checked = selected.includes(option.label);
          const locked = full && !checked;
          return (
            <label
              key={option.label}
              onAnimationEnd={flashOf(index).onAnimationEnd}
              className={cn(
                ROW,
                locked ? LOCKED : PICKABLE,
                flashOf(index).className,
              )}
            >
              <RowKey number={index + 1} />
              <Checkbox
                className="mt-0.5"
                checked={checked}
                disabled={disabled || locked}
                aria-keyshortcuts={String(index + 1)}
                aria-describedby={
                  option.description === undefined
                    ? undefined
                    : describedBy(index)
                }
                onCheckedChange={(next) => toggle(option.label, next)}
              />
              {text(option, index)}
            </label>
          );
        })}
        {otherRow(
          <Checkbox
            checked={other?.chosen ?? false}
            disabled={disabled || otherLocked}
            aria-keyshortcuts={String(options.length + 1)}
            onCheckedChange={(next) => {
              if (next) setFlash(options.length);

              other?.onChosenChange(next);
            }}
          />,
          otherLocked,
        )}
      </div>
    );
  }

  const chosenIndex = options.findIndex((option) =>
    selected.includes(option.label),
  );

  const value = other?.chosen === true ? OTHER : chosenValue(chosenIndex);

  return (
    <RadioGroup
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next === OTHER) {
          setFlash(options.length);
          other?.onChosenChange(true);
          return;
        }

        const index = options.findIndex((_, at) => optionValue(at) === next);
        if (index === -1) return;

        setFlash(index);
        onSelectedChange([options[index].label]);
      }}
      className="flex min-w-0 flex-col gap-0.5"
    >
      {options.map((option, index) => (
        <label
          key={option.label}
          onAnimationEnd={flashOf(index).onAnimationEnd}
          className={cn(ROW, PICKABLE, flashOf(index).className)}
        >
          <RowKey number={index + 1} />
          <RadioGroupItem
            className="mt-0.5"
            value={optionValue(index)}
            aria-keyshortcuts={String(index + 1)}
            aria-describedby={
              option.description === undefined ? undefined : describedBy(index)
            }
          />
          {text(option, index)}
        </label>
      ))}
      {otherRow(
        <RadioGroupItem
          value={OTHER}
          aria-keyshortcuts={String(options.length + 1)}
        />,
        false,
      )}
    </RadioGroup>
  );
}
