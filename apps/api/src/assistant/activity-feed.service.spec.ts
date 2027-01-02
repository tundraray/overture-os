import fc from 'fast-check';

import type {
  AssistantActivitiesRepository,
  IdentityUsersRepository,
  MessagesRepository,
  TrackerTaskRunsRepository,
  TurnEntryRow,
} from '@overture-os/db';

import { ActivityFeedService } from './activity-feed.service';
import type { ActivityLinksService } from './activity-links.service';

/** An entry of the conversation with the assistant and its words; a later one in the list is a minute later. */
type Said = TurnEntryRow['entry'] & { readonly text?: string };

/** An entry or a run of an activity at a minute of the conversation. */
interface Recorded {
  readonly minute: number;
  readonly activityId: string;
}

interface History {
  readonly said: readonly Said[];
  readonly entries?: readonly (Recorded & { readonly text: string })[];
  readonly runs?: readonly (Recorded & { readonly refusal: string | null })[];
}

const MINUTE = 60_000;
const START = Date.parse('2026-12-10T12:00:00.000Z');
const at = (minute: number) => new Date(START + minute * MINUTE);

const user = (text: string): Said => ({
  kind: 'user_message',
  content: {},
  text,
});

const goalOf = (trackerTaskId: string): Said => ({
  kind: 'user_message',
  content: { trackerTaskId },
  text: `goal of ${trackerTaskId}`,
});

const step = (text: string): Said => ({
  kind: 'model_answer',
  content: { toolCalls: ['call-1'] },
  text,
});

const marked = (activityId?: string): Said => ({
  kind: 'tool_result',
  content: activityId === undefined ? {} : { activityId },
});

const answer = (text: string): Said => ({
  kind: 'model_answer',
  content: { toolCalls: [] },
  text,
});

const stopped: Said = { kind: 'event', content: { event: 'stopped' } };

/** The feed of an activity over the history, a line per item. */
async function feedOf(
  activityId: string,
  { said, entries = [], runs = [] }: History,
) {
  const byTime = <Row extends Recorded>(rows: readonly Row[]) =>
    rows
      .filter((row) => row.activityId === activityId)
      .toSorted((a, b) => a.minute - b.minute);

  const service = new ActivityFeedService(
    {
      entries: async () =>
        byTime(entries)
          .map(({ minute, text }, index) => ({
            id: `entry-${index}`,
            text,
            status: null,
            links: [],
            createdAt: at(minute),
          }))
          .toReversed(),
    } as unknown as AssistantActivitiesRepository,
    { shown: async () => new Map() } as unknown as ActivityLinksService,
    {
      all: async () =>
        byTime(runs).map(({ minute, refusal }, index) => ({
          run: { id: `run-${index}`, createdAt: at(minute), refusal },
        })),
    } as unknown as TrackerTaskRunsRepository,
    {
      turnEntries: async () =>
        said.map((entry, index) => ({ seq: index + 1, entry })),
      textsOf: async (_id: string, seqs: readonly number[]) =>
        said.flatMap(({ kind, text }, index) =>
          seqs.includes(index + 1)
            ? [
                {
                  seq: index + 1,
                  kind,
                  text,
                  fileNames: [],
                  createdAt: at(index),
                },
              ]
            : [],
        ),
    } as unknown as MessagesRepository,
    {
      findById: async () => ({ assistantThreadId: 'assistant-1' }),
    } as unknown as IdentityUsersRepository,
  );

  const feed = await service.read(activityId, 'anna');
  return feed.map((item) => {
    switch (item.kind) {
      case 'run':
        return { at: item.at, line: `run: ${item.refusal ?? 'started'}` };
      case 'entry':
        return { at: item.at, line: `entry: ${item.text}` };
      case 'message':
        return { at: item.at, line: `${item.author}: ${item.text}` };
    }
  });
}

// Red if a message added in the middle of a turn is lost, a turn about two activities is in one feed only, the goal of
// an activity reads as the user's words, or a refused run is left out.
describe('the feed of an activity', () => {
  const history: History = {
    said: [
      user('How are the deliveries?'),
      step('Looking'),
      marked('deliveries'),
      user('And the rules?'),
      step('Looking again'),
      marked('rules'),
      answer('Both go on'),
      user('What is the weather?'),
      step('Looking outside'),
      marked(),
      answer('Snow'),
      goalOf('deliveries'),
      answer('Two deliveries are late'),
    ],
    entries: [
      { activityId: 'deliveries', minute: -2, text: 'Started' },
      { activityId: 'deliveries', minute: 20, text: 'Two are late' },
    ],
    runs: [
      { activityId: 'deliveries', minute: 11, refusal: null },
      { activityId: 'deliveries', minute: 30, refusal: 'agent_unavailable' },
    ],
  };

  it.each([
    {
      activityId: 'deliveries',
      lines: [
        'entry: Started',
        'user: How are the deliveries?',
        'user: And the rules?',
        'assistant: Both go on',
        'run: started',
        'assistant: Two deliveries are late',
        'entry: Two are late',
        'run: agent_unavailable',
      ],
    },
    {
      activityId: 'rules',
      lines: [
        'user: How are the deliveries?',
        'user: And the rules?',
        'assistant: Both go on',
      ],
    },
  ])('$activityId', async ({ activityId, lines }) => {
    const feed = await feedOf(activityId, history);
    expect(feed.map(({ line }) => line)).toEqual(lines);
  });
});

// Red if the words of a turn get into the feed of an activity the turn is not about, or a feed goes back in time.
it('the words of a turn are in the feeds of exactly its activities, the oldest first', async () => {
  const ACTIVITIES = ['a', 'b', 'c'];

  const turn = fc.record({
    /** The activity whose time began the turn; `null` — the user's message did. */
    sentBy: fc.option(fc.constantFrom(...ACTIVITIES)),
    marks: fc.array(fc.option(fc.constantFrom(...ACTIVITIES)), {
      maxLength: 4,
    }),
    added: fc.boolean(),
    end: fc.constantFrom('answer', 'stopped'),
  });

  const recorded = fc.record({
    activityId: fc.constantFrom(...ACTIVITIES),
    minute: fc.integer({ min: -5, max: 60 }),
  });

  await fc.assert(
    fc.asyncProperty(
      fc.array(turn, { maxLength: 6 }),
      fc.array(recorded, { maxLength: 5 }),
      fc.array(recorded, { maxLength: 5 }),
      async (turns, entries, runs) => {
        const said = turns.flatMap(({ sentBy, marks, added, end }, index) => [
          sentBy === null ? user(`asked ${index}`) : goalOf(sentBy),
          ...marks.flatMap((mark) => [
            step('Looking'),
            marked(mark ?? undefined),
          ]),
          ...(added ? [user(`added ${index}`)] : []),
          end === 'answer' ? answer(`answered ${index}`) : stopped,
        ]);

        for (const activityId of ACTIVITIES) {
          const feed = await feedOf(activityId, {
            said,
            entries: entries.map((row) => ({ ...row, text: 'Noted' })),
            runs: runs.map((row) => ({ ...row, refusal: null })),
          });

          const words = turns.flatMap(({ sentBy, marks, added, end }, index) =>
            sentBy === activityId || marks.includes(activityId)
              ? [
                  ...(sentBy === null ? [`user: asked ${index}`] : []),
                  ...(added ? [`user: added ${index}`] : []),
                  ...(end === 'answer' ? [`assistant: answered ${index}`] : []),
                ]
              : [],
          );

          expect(
            feed
              .map(({ line }) => line)
              .filter((line) => /^(user|assistant):/.test(line)),
          ).toEqual(words);

          const times = feed.map((item) => item.at);
          expect(times).toEqual(times.toSorted());
        }
      },
    ),
  );
});
