import type { SuggestionConfig } from '@assistant-ui/react';

import type { ChatTranslator } from '../../translators';

const NEW_CHAT_STARTERS = [
  'meetingPlan',
  'clientLetter',
  'explainOkr',
  'teamBuilding',
] as const;

const ASSISTANT_STARTERS = [
  'everyMorning',
  'studyFile',
  'compareOptions',
] as const;

const suggestionsOf = (
  starters: readonly (
    (typeof NEW_CHAT_STARTERS)[number] | (typeof ASSISTANT_STARTERS)[number]
  )[],
  t: ChatTranslator,
): SuggestionConfig[] =>
  starters.map((starter) => ({
    title: t(`starter.${starter}.title`),
    label: t(`starter.${starter}.label`),
    prompt: t(`starter.${starter}.prompt`),
  }));

/** TH-03 starter suggestions (UXRD 10.4) in the page's language: the card shows title and label, a click sends the prompt. */
export const welcomeSuggestions = (t: ChatTranslator): SuggestionConfig[] =>
  suggestionsOf(NEW_CHAT_STARTERS, t);

/** The starter suggestions of the assistant's conversation before its first message. */
export const assistantSuggestions = (t: ChatTranslator): SuggestionConfig[] =>
  suggestionsOf(ASSISTANT_STARTERS, t);
