import { http, HttpResponse } from 'msw';

import { fileContentUrl } from '@overture-os/client';
import type {
  AnswerToolCall,
  ConversationView,
  FileSummary,
  HistoryEntry,
} from '@overture-os/contracts';
import {
  conversationView,
  fixtureId,
  historyEntry,
} from '@overture-os/contracts/testing';

/** The chat of a conversation view with some of its fields changed. */
export const chatOf = (
  overrides: Partial<ConversationView['chat']>,
): ConversationView['chat'] => ({ ...conversationView().chat, ...overrides });

const QUESTION = 'Why did the checkout time out last night?';
export const ANSWER =
  'The payment gateway answered in **31 seconds**, and the checkout waits for 30.';

export const ask = (seq = 1, text = QUESTION) =>
  historyEntry({ kind: 'task', seq, content: { text } });

export const say = (
  seq: number,
  text = ANSWER,
  toolCalls: AnswerToolCall[] = [],
  reasoning: string | null = null,
) =>
  historyEntry({
    kind: 'model_answer',
    seq,
    content: { text, toolCalls, reasoning },
  });

/** A call of a built-in tool, or of an MCP server's tool when `extra` names the server. */
export const toolCall = (
  callId: string,
  tool: string,
  args: unknown,
  extra: Partial<AnswerToolCall> = {},
): AnswerToolCall => ({
  callId,
  tool,
  server: null,
  args,
  state: 'done',
  ...extra,
});

type ResultContent = Partial<
  Extract<HistoryEntry, { kind: 'tool_result' }>['content']
>;

export const resultOf = (
  { callId, tool, server, args }: AnswerToolCall,
  seq: number,
  content: ResultContent = {},
) =>
  historyEntry({
    kind: 'tool_result',
    seq,
    content: { callId, tool, server, args, text: 'Done', ...content },
  });

/** A call and how it ended; `null` — it has no result yet. */
export type Step = [AnswerToolCall, ResultContent | null];

/** One turn: the question, an answer with the calls, their results and, unless `answer` is `null`, the final answer. */
export function turnOf(
  steps: Step[],
  {
    text = '',
    reasoning = null,
    answer = ANSWER,
  }: {
    text?: string;
    reasoning?: string | null;
    answer?: string | null;
  } = {},
): HistoryEntry[] {
  const results = steps.flatMap(([call, content], index) =>
    content === null ? [] : [resultOf(call, index + 3, content)],
  );

  return [
    ask(),
    say(
      2,
      text,
      steps.map(([call]) => call),
      reasoning,
    ),
    ...results,
    ...(answer === null ? [] : [say(steps.length + 3, answer)]),
  ];
}

export const IMAGE: FileSummary = {
  id: fixtureId(11),
  name: 'latency-by-hour.png',
  mediaType: 'image/png',
  kind: 'image',
  size: 48_200,
};

export const REPORT: FileSummary = {
  id: fixtureId(12),
  name: 'checkout-incident-report-for-the-payments-team.csv',
  mediaType: 'text/csv',
  kind: 'text',
  size: 1_240_000,
};

const CHART = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
<rect width="480" height="270" fill="#f2f2f2"/>
<g fill="#7a7a7a">${[60, 80, 70, 190, 90, 65]
  .map(
    (height, index) =>
      `<rect x="${40 + index * 70}" y="${240 - height}" width="44" height="${height}"/>`,
  )
  .join('')}</g></svg>`;

/** The bytes of the picture. */
export const imageContent = http.get(
  fileContentUrl(IMAGE.id),
  () =>
    new HttpResponse(CHART, { headers: { 'Content-Type': 'image/svg+xml' } }),
);
