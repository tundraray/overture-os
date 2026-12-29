import type { QuoteInfo } from '@assistant-ui/react';

/** The library's quote as a sent message's metadata carries it (`metadata.custom.quote`). */
export const isQuoteInfo = (value: unknown): value is QuoteInfo =>
  typeof value === 'object' &&
  value !== null &&
  'text' in value &&
  typeof value.text === 'string' &&
  'messageId' in value &&
  typeof value.messageId === 'string';
