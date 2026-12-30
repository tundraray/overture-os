// runtime-fixes / send - FeedStore unit test (no React, no network: `createFeedStore` over a stub `api`).
// Design Doc: docs/features/runtime-fixes/design-send.md (KD-3, "C3 · Components: web"). PRD: docs/features/runtime-fixes/prd.md (AC-03.1).
// Generated: 2026-11-28 | Part: send | Test type: Unit (provenAt: unit for the web half of AC-03.1)
//
// One table-driven test: the key rule is one rule with a few rows. The server half of the rule (a repeat creates nothing)
// is proven by `apps/api/test/runtime-fixes-send.int.e2e-spec.ts`; this file proves only which key the web puts in the body.
// Not tested: that `crypto.randomUUID` returns a UUID, the `messageId: null` handling (existing code, unchanged), the request
// wiring of `threadsApiClient` (typecheck against the contracts schema).

import { describe, expect, it, vi } from 'vitest';
import type { AgentWaitReason, FileSummary } from '@overture-os/contracts';
import {
  conversationView,
  fixtureId,
  historyEntry,
} from '@overture-os/contracts/testing';
import { silentAnnouncer } from './testing';
import type { ComposerFile } from './composer-seed';
import { createFeedStore } from './feed-store';
import type { FeedSource } from './feed-source';
import type { ThreadsApiClient } from './threads-api-client';
import { ApiRequestError } from './api-request';

/** One send of a row: from the composer or quiet, accepted or not. */
type Step = {
  readonly quiet: boolean;
  readonly accepted: boolean;
  /** The message, when it is not the one every other step sends. */
  readonly text?: string;
  readonly options?: Parameters<ReturnType<typeof createFeedStore>['send']>[1];
};

const composerFails: Step = { quiet: false, accepted: false };
const composerSends: Step = { quiet: false, accepted: true };
const quietFails: Step = { quiet: true, accepted: false };

const thread: FeedSource = {
  kind: 'thread',
  threadId: '0b6f3c1e-6d0a-4a8e-9f57-0c1b2d3e4f50',
};
const agent: FeedSource = {
  kind: 'agent',
  agentId: '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
};

/** The keys of the calls named by the order their first use appears: ['a', 'a'] — one key twice. */
function keyPattern(keys: readonly string[]): string[] {
  const names = new Map<string, string>();
  return keys.map((key) => {
    if (!names.has(key)) names.set(key, String.fromCharCode(97 + names.size));
    return names.get(key) as string;
  });
}

describe('feed-store - send key (KD-3)', () => {
  // AC: AC-03.1 "…the interface repeats the send with the same key…" (the web half: the retry after an error carries the failed send's key)
  // Catches: a key made anew on every request, which never catches the one retry the web really makes (the user sends the
  //   returned text again after an error); or a key that outlives a success, so the NEXT, different message is swallowed
  //   as a repeat; or a corrected message sent under the failed key, which the server drops as a
  //   repeat; or a quiet send that takes or clears the composer's failed key.
  it.each([
    {
      row: 'A: retry after a failed send, conversation',
      source: thread,
      steps: [composerFails, composerSends],
      pattern: ['a', 'a'],
    },
    {
      row: 'A: retry after a failed send, sub-agent',
      source: agent,
      steps: [composerFails, composerSends],
      pattern: ['a', 'a'],
    },
    {
      row: 'B: next send after a success',
      source: thread,
      steps: [composerSends, composerSends],
      pattern: ['a', 'b'],
    },
    {
      row: 'C: a quiet send between a failure and its retry',
      source: thread,
      steps: [composerFails, quietFails, composerSends],
      pattern: ['a', 'b', 'a'],
    },
    {
      row: 'D: the text corrected after a failure',
      source: thread,
      steps: [composerFails, { ...composerSends, text: 'corrected' }],
      pattern: ['a', 'b'],
    },
    {
      row: 'D: a file added after a failure',
      source: thread,
      steps: [
        composerFails,
        {
          ...composerSends,
          options: { files: [upload(1, 'a.csv', true).tile] },
        },
      ],
      pattern: ['a', 'b'],
    },
    {
      row: 'D: plan mode chosen after a failure',
      source: thread,
      steps: [
        composerFails,
        {
          ...composerSends,
          options: { tools: [{ kind: 'plan' }] },
        } satisfies Step,
      ],
      pattern: ['a', 'b'],
    },
    {
      row: 'D: a mention added after a failure',
      source: thread,
      steps: [
        composerFails,
        {
          ...composerSends,
          options: {
            pills: [
              {
                ref: { kind: 'conversation', id: 'mentioned' },
                title: 'Report',
              },
            ],
          },
        } satisfies Step,
      ],
      pattern: ['a', 'b'],
    },
  ])(
    'KD-3 AC-03.1: $row — keys of the calls follow $pattern',
    async ({ source, steps, pattern }) => {
      const keys: string[] = [];
      let call = 0;
      const answer = (sendKey: string) => {
        keys.push(sendKey);
        const step = steps[call];
        call += 1;
        return step.accepted
          ? Promise.resolve({ messageId: null })
          : Promise.reject(new Error('response lost'));
      };
      const api = {
        sendThreadMessage: vi.fn((_id: string, _text: string, key: string) =>
          answer(key),
        ),
        sendAgentMessage: vi.fn((_id: string, _text: string, key: string) =>
          answer(key),
        ),
        // The re-read after an accepted send fails quietly: the read never rejects.
        getConversation: vi.fn(() => Promise.reject(new Error('no read'))),
        getAgentPage: vi.fn(() => Promise.reject(new Error('no read'))),
      } as unknown as ThreadsApiClient;
      const store = createFeedStore({
        source,
        api,
        announcer: silentAnnouncer,
        logger: { info: vi.fn(), warn: vi.fn() },
      });

      for (const step of steps) {
        const sent = store.send(
          step.text ?? 'retry me',
          step.quiet ? { quiet: true } : step.options,
        );
        if (step.accepted) await expect(sent).resolves.toBeUndefined();
        else await expect(sent).rejects.toThrow('response lost');
      }

      expect(keyPattern(keys)).toEqual(pattern);
      // An accepted composer send leaves no failure behind, so its key is never repeated.
      expect(store.getState().sendFailure).toBeNull();
    },
  );
});

describe('feed-store - queue announcement (turn-context FR-11)', () => {
  // AC: turn-context design-web §AC FR-11 "…the screen reader announces MC-8 once when the main agent is queued."
  // Catches: an announcement on every re-read while the root stays queued (the reader repeats it every few seconds).
  it('announces the queue once when the root moves from no wait reason to agent_limit, and not on the next re-read', async () => {
    const reasons: (AgentWaitReason | null)[] = [
      null,
      'agent_limit',
      'agent_limit',
    ];
    let read = 0;
    const api = {
      getConversation: vi.fn(async () => {
        const waitReason = reasons[read];
        read += 1;
        return conversationView({
          chat: {
            status: 'working',
            failureReason: null,
            rootAgentId: 'root',
            model: 'claude-haiku-4-5',
            reasoning: 'off',
            retryable: false,
            compactable: false,
            waitReason,
            contextTokens: null,
            compactionThreshold: 180_000,
            cli: null,
            costUsd: 0,
          },
        });
      }),
    } as unknown as ThreadsApiClient;
    const announce = vi.fn();
    const store = createFeedStore({
      source: thread,
      api,
      announcer: { getState: () => ({ announce }) },
      logger: { info: vi.fn(), warn: vi.fn() },
    });

    // The first load, then two re-reads that both find the root queued.
    await store.load();
    await store.load();
    await store.load();

    expect(read).toBe(3);
    expect(announce.mock.calls).toEqual([['announce.agentQueued']]);
  });
});

describe('feed-store - re-read after a closed trainer conversation (trainer-continue KD-3)', () => {
  // AC: trainer-continue DC-7, §Risks (the first): the agent was deleted in another tab, the screen still shows the field.
  // Catches: a refusal TRAINER_NOT_ACCEPTING that leaves the footer as it was until the next live event, or a re-read on
  //   every refusal.
  // context-compaction KD-10, §Risks "Экран отстал от сервера": a compact refused with COMPACT_NOT_AVAILABLE shows no error
  //   and re-reads the view once, so the command disappears.
  it.each([
    { command: 'send', code: 'TRAINER_NOT_ACCEPTING', reads: 1, shown: true },
    { command: 'retry', code: 'TRAINER_NOT_ACCEPTING', reads: 1, shown: true },
    { command: 'send', code: 'TRAINING_FORBIDDEN', reads: 0, shown: true },
    {
      command: 'compact',
      code: 'COMPACT_NOT_AVAILABLE',
      reads: 1,
      shown: false,
    },
  ] as const)(
    'a refused $command with $code re-reads the view $reads time(s)',
    async ({ command, code, reads, shown }) => {
      const refusal = new ApiRequestError({
        kind: 'http',
        method: 'POST',
        path: `/api/threads/t/${command}`,
        status: 409,
        code,
        reason: 'agent_deleted',
      });
      const api = {
        sendThreadMessage: vi.fn(() => Promise.reject(refusal)),
        retryThread: vi.fn(() => Promise.reject(refusal)),
        compactThread: vi.fn(() => Promise.reject(refusal)),
        getConversation: vi.fn(() => Promise.resolve(conversationView())),
      } as unknown as ThreadsApiClient;
      const store = createFeedStore({
        source: thread,
        api,
        announcer: silentAnnouncer,
        logger: { info: vi.fn(), warn: vi.fn() },
      });

      const run = {
        send: () => store.send('continue'),
        retry: store.retry,
        compact: store.compact,
      }[command]();
      if (shown) await expect(run).rejects.toBe(refusal);
      else await expect(run).resolves.toBeUndefined();

      expect(api.getConversation).toHaveBeenCalledTimes(reads);
    },
  );
});

// Catches: a revocation that loses its command and leaves the allowed program allowed.
it('revoking the permission of one command names that command', async () => {
  const revokeTool = vi.fn(() => Promise.resolve());
  const store = createFeedStore({
    source: thread,
    api: {
      revokeTool,
      getConversation: () => Promise.resolve(conversationView()),
    } as unknown as ThreadsApiClient,
    announcer: silentAnnouncer,
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  const pair = {
    server: 'plugin:project_folder',
    tool: 'run_program',
    command: 'python a.py',
  };
  await store.revokeTool(pair);
  expect(revokeTool).toHaveBeenCalledWith(thread.threadId, pair);
});

/** A tile of the composer whose upload the row ends: `finish` gives the summary, `fail` the failure. */
type Upload = { tile: ComposerFile; finish: () => void; fail: () => void };

/** File names by id: the log names a sent file. */
const fileNames = new Map<string, string>();

function upload(n: number, name: string, uploaded: boolean): Upload {
  const summary: FileSummary = {
    id: fixtureId(n),
    name,
    mediaType: 'application/octet-stream',
    kind: 'other',
    size: 1024,
  };
  fileNames.set(summary.id, name);
  let finish = (): void => undefined;
  let fail = (): void => undefined;
  const outcome = uploaded
    ? Promise.resolve(summary)
    : new Promise<FileSummary>((resolve, reject) => {
        finish = () => resolve(summary);
        fail = () => reject(new Error('upload lost'));
      });
  const base = {
    key: `tile-${n}`,
    file: new File([], name),
    upload: new AbortController(),
    outcome,
  };
  return {
    tile: uploaded
      ? { ...base, status: 'uploaded', summary }
      : { ...base, status: 'uploading', progress: 40 },
    finish,
    fail,
  };
}

/** The store over an api that takes every message, except the first send of the text `refused`. */
function sendHarness(refused: string | undefined) {
  const sent: string[] = [];
  const keys = new Map<string, string>();
  let refusedOnce = false;
  const api = {
    sendThreadMessage: vi.fn(
      async (
        _id: string,
        text: string,
        key: string,
        extra: { files?: string[] },
      ) => {
        if (!keys.has(key)) keys.set(key, `k${keys.size + 1}`);
        const files = (extra.files ?? []).map((id) => fileNames.get(id));
        sent.push(`${text}[${files.join(',')}]#${keys.get(key)}`);
        if (text === refused && !refusedOnce) {
          refusedOnce = true;
          throw new Error('refused');
        }
        return { messageId: `m${sent.length}` };
      },
    ),
    // The re-read after an accepted send fails quietly: the read never rejects.
    getConversation: vi.fn(() => Promise.reject(new Error('no read'))),
  } as unknown as ThreadsApiClient;
  const store = createFeedStore({
    source: thread,
    api,
    announcer: silentAnnouncer,
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  const log: string[] = [];
  /** The waiting tray entries, the sends with their files and keys, and the failure with its tiles. */
  const snap = (): void => {
    const { optimistic, sendFailure } = store.getState();
    const waiting = optimistic
      .filter((entry) => entry.waiting)
      .map((entry) => `${entry.text}·${entry.files}`);
    const failure =
      sendFailure === null
        ? '-'
        : `${sendFailure.text}[${sendFailure.files
            .map((tile) => `${tile.file.name} ${tile.status}`)
            .join(',')}]${sendFailure.uploadFailed ? ' upload' : ''}`;
    log.push(
      `waiting: ${waiting.join(' ') || '-'}; sent: ${sent.join(' ') || '-'}; failure: ${failure}`,
    );
  };
  return { store, snap, log };
}

describe('feed-store - the chat of an agent a CLI leads', () => {
  // Catches: a file or the chosen model lost on the way to a delegated CLI, a message sent before its files are on the
  //   computer, or a put-off message of that chat that no button can send.
  it('sends the files and the choice once the place is prepared, and a put-off message by the agent', async () => {
    const { tile } = upload(1, 'a.csv', true);
    const calls: unknown[] = [];
    const store = createFeedStore({
      source: agent,
      api: {
        sendAgentMessage: (
          id: string,
          text: string,
          _key: string,
          more: unknown,
        ) => {
          calls.push(['send', id, text, more]);
          return Promise.resolve({ messageId: 'm1' });
        },
        sendDelayed: (id: string, delayedId: string) => {
          calls.push(['send now', id, delayedId]);
          return Promise.resolve({ refusal: null });
        },
        // The re-read after a command fails quietly.
        getAgentPage: () => Promise.reject(new Error('no read')),
      } as unknown as ThreadsApiClient,
      announcer: silentAnnouncer,
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    const choice = { model: 'opus', effort: null };

    await store.send('fix it', {
      files: [tile],
      cli: {
        start: undefined,
        choice,
        prepare: (files) => {
          calls.push(['prepare', files.map(({ name }) => name)]);
          return Promise.resolve();
        },
      },
    });
    await store.sendDelayedNow('d1');

    const id = agent.kind === 'agent' ? agent.agentId : '';
    expect(calls).toEqual([
      ['prepare', ['a.csv']],
      ['send', id, 'fix it', { files: [(await tile.outcome).id], cli: choice }],
      ['send now', id, 'd1'],
    ]);
  });
});

describe('feed-store - where a message for a CLI stands', () => {
  // Catches: a message shown as taken by the CLI while the server holds it until the compaction ends, or held in the
  //   tray after that.
  it('waits in the tray while the CLI compacts its context, and only then', async () => {
    const entries = [historyEntry({ kind: 'task', seq: 1 })];
    let status: 'idle' | 'working' = 'idle';
    const store = createFeedStore({
      source: thread,
      api: {
        getConversation: () =>
          Promise.resolve(
            conversationView({
              entries,
              chat: {
                ...conversationView().chat,
                status,
                cli: {
                  executor: 'codex',
                  placeId: 'p1',
                  model: null,
                  effort: null,
                  costUsd: null,
                  offline: false,
                  closed: null,
                },
              },
            }),
          ),
        compactThread: () => {
          status = 'working';
          return Promise.resolve();
        },
        sendThreadMessage: () => Promise.resolve({ messageId: 'm1' }),
      } as unknown as ThreadsApiClient,
      announcer: silentAnnouncer,
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    const places: (string | undefined)[] = [];
    store.subscribe(({ optimistic }, before) => {
      if (optimistic.length > before.optimistic.length)
        places.push(optimistic.at(-1)?.place);
    });
    await store.load();

    await store.compact();
    await store.send('during');
    // The turn of the held message follows at once, so the conversation is never idle in between.
    entries.push(
      historyEntry({
        kind: 'event',
        seq: 2,
        content: { event: 'compacted' },
      }),
    );
    await store.load();
    await store.send('after');

    expect(places).toEqual(['tray', 'feed']);
  });
});

describe('feed-store - send order and waiting for files (conversation-files KD-3)', () => {
  // AC: conversation-files DC-1, DC-2, DC-3, DC-6, Invariants 1-2.
  // Catches: a second message that overtakes the one waiting for its files; a file lost when its message does not go;
  //   a retry after a refusal that carries another key or other files; a message that goes before its files uploaded.
  it.each<{
    row: string;
    refused?: string;
    run: (h: ReturnType<typeof sendHarness>) => Promise<void>;
    log: string[];
  }>([
    {
      row: 'every tile uploaded: the message goes at once with its files in tile order',
      run: async ({ store, snap }) => {
        const a = upload(1, 'a.csv', true);
        const b = upload(2, 'b.png', true);
        await store.send('look', { files: [b.tile, a.tile] });
        snap();
      },
      log: ['waiting: -; sent: look[b.png,a.csv]#k1; failure: -'],
    },
    {
      row: 'a tile still uploading: the message waits in the tray and goes once the file is uploaded',
      run: async ({ store, snap }) => {
        const a = upload(1, 'a.csv', false);
        const sent = store.send('look', { files: [a.tile] });
        await Promise.resolve();
        snap();
        a.finish();
        await sent;
        snap();
      },
      log: [
        'waiting: look·1; sent: -; failure: -',
        'waiting: -; sent: look[a.csv]#k1; failure: -',
      ],
    },
    {
      row: 'a text message sent while the first waits goes after it',
      run: async ({ store, snap }) => {
        const a = upload(1, 'a.csv', false);
        const first = store.send('first', { files: [a.tile] });
        const second = store.send('second');
        await Promise.resolve();
        snap();
        a.finish();
        await Promise.all([first, second]);
        snap();
      },
      log: [
        'waiting: first·1 second·0; sent: -; failure: -',
        'waiting: -; sent: first[a.csv]#k1 second[]#k2; failure: -',
      ],
    },
    {
      row: 'the upload of the first fails: its text and tiles are the failure, the second goes',
      run: async ({ store, snap }) => {
        const a = upload(1, 'a.csv', false);
        const b = upload(2, 'b.png', true);
        const first = store.send('first', {
          files: [b.tile, a.tile],
        });
        const second = store.send('second');
        a.fail();
        await expect(first).rejects.toThrow('upload lost');
        await second;
        snap();
      },
      log: [
        'waiting: -; sent: second[]#k1; failure: first[b.png uploaded,a.csv failed] upload',
      ],
    },
    {
      row: 'the server refuses a message with files: the retry carries the same key and files',
      refused: 'look',
      run: async ({ store, snap }) => {
        const a = upload(1, 'a.csv', true);
        await expect(store.send('look', { files: [a.tile] })).rejects.toThrow(
          'refused',
        );
        snap();
        const returned = store.getState().sendFailure?.files ?? [];
        await store.send('look', { files: returned });
        snap();
      },
      log: [
        'waiting: -; sent: look[a.csv]#k1; failure: look[a.csv uploaded]',
        'waiting: -; sent: look[a.csv]#k1 look[a.csv]#k1; failure: -',
      ],
    },
  ])('$row', async ({ refused, run, log }) => {
    const harness = sendHarness(refused);

    await run(harness);

    expect(harness.log).toEqual(log);
  });
});
