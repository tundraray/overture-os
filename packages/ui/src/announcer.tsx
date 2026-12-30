'use client';

import { useMessages, useTranslations, type TranslationValues } from 'use-intl';
import { useStore } from 'zustand';

import { toolCallLabels } from './tool-labels';
import type { AnnouncementValues, AnnouncerStore } from './announcer-store';

type ValueText = (
  value: AnnouncementValues[string],
) => TranslationValues[string];

/**
 * Values ready for `t`: a built-in tool reads by its catalogue title (`toolCallLabels`); a
 * phrase value reads as its translated text.
 */
function useValueText(): ValueText {
  const t = useTranslations();
  const { tools } = useMessages();
  return (value) => {
    if (typeof value !== 'object' || value === null || value instanceof Date)
      return value;
    if ('builtinTool' in value)
      return toolCallLabels(tools, {
        tool: value.builtinTool,
        server: null,
        actionTitle: value.title,
      }).title;
    return t(value.message, value.values);
  };
}

function resolveValues(
  text: ValueText,
  values: AnnouncementValues | undefined,
): TranslationValues | undefined {
  if (values === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, text(value)]),
  );
}

/**
 * The shell's only polite live region (design-web.md). The region itself stays mounted and shows one live message: the
 * phrases announced together, each its own node so they are read in turn; a later announce replaces them, and a
 * repeated phrase is a new node, spoken again. The store holds keys with values; each phrase is translated here, in
 * the page's language (KD-5).
 */
export function Announcer({ announcer }: { announcer: AnnouncerStore }) {
  const t = useTranslations();
  const text = useValueText();
  const queue = useStore(announcer, (state) => state.queue);
  return (
    <div role="status" aria-live="polite" className="sr-only">
      {queue.map(({ seq, announcement }) => (
        <span key={seq} className="block">
          {t(announcement.key, resolveValues(text, announcement.values))}
        </span>
      ))}
    </div>
  );
}
