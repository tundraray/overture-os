// schedules-search-memory / schedules - web integration (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/schedules-search-memory/design-schedules.md, the pages section: the open schedule page re-reads after its term.
//
// Harness (src/test/, as self-learning-web.int.test.tsx): `renderWithRuntime({ pathname })` mounts the shell with mocked next/navigation;
//   MSW server from '@/test/msw-server' (`onUnhandledRequest: 'error'`); answers built to pass the schemas of `packages/contracts`
//   (`ScheduleView`). Page TZ = 'Europe/Berlin' (vitest.config.ts).
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore. The page and `schedulesApi` are real.
//
// Server-side proofs are not repeated here: schedule rules, rights and runs are apps/api schedules-search-memory-schedules (UC-1 .. UC-6).
// The schedule page is tested only for its re-read after the term, with no live event to prompt it.

import { cleanup, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  ScheduleViewSchema,
  type ScheduleBody,
  type ScheduleView,
} from '@overture-os/contracts';
import { fixtureId, threadList } from '@overture-os/contracts/testing';

import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const THREAD_ID = fixtureId(91);
const AGENT_ID = fixtureId(92);
const SCHEDULE_ID = fixtureId(93);
const AGENT_NAME = 'Log review';
const INSTRUCTION = 'Collect the overnight errors of the payment services';
/** Monday 7 January 2030, 09:00 in Berlin. */
const NEXT_RUN_AT = '2030-01-07T08:00:00.000Z';

/** The schedule as POST /api/schedules answers it. */
function createdSchedule(body: ScheduleBody): ScheduleView {
  return ScheduleViewSchema.parse({
    id: SCHEDULE_ID,
    name: body.instruction.slice(0, 100),
    instruction: body.instruction,
    rule: body.rule,
    timeZone: body.timeZone,
    target: body.target,
    createdAt: '2030-01-04T10:00:00.000Z',
    agent: { id: AGENT_ID, kind: 'agent', name: AGENT_NAME, available: true },
    conversation:
      body.target === 'this_conversation'
        ? { id: THREAD_ID, title: 'Conversation', deleted: false }
        : null,
    state: 'active',
    pausedBecause: null,
    nextRunAt: NEXT_RUN_AT,
    lastRun: null,
    access: body.access,
  } satisfies ScheduleView);
}

describe('schedules: the open page after its term', () => {
  // Risk: a trigger refused for the same reason as the one before it sends no live event, even when it pauses the schedule; the
  //   open page must still re-read after the term instead of showing «Active» until a reload.
  it('re-reads the schedule a few seconds after its next term and shows the pause the pass made', async () => {
    const active = createdSchedule({
      name: '',
      instruction: INSTRUCTION,
      agentId: AGENT_ID,
      rule: { kind: 'daily', time: '09:00' },
      timeZone: 'Europe/Berlin',
      target: 'this_conversation',
      conversationId: THREAD_ID,
      language: 'en',
      access: 'read',
    });
    const paused: ScheduleView = {
      ...active,
      conversation: { id: THREAD_ID, title: 'Conversation', deleted: true },
      state: 'paused',
      pausedBecause: 'conversation_deleted',
      nextRunAt: null,
    };
    let reads = 0;
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/schedules/${SCHEDULE_ID}`, () => {
        reads += 1;
        return HttpResponse.json(
          Date.now() < Date.parse(NEXT_RUN_AT) ? active : paused,
        );
      }),
      http.get(`${API}/api/schedules/${SCHEDULE_ID}/runs`, () =>
        HttpResponse.json({ runs: [], nextCursor: null }),
      ),
    );
    // The page's code is loaded on the first visit: a visit before the fake clock starts, so no import runs under it.
    renderWithRuntime({ pathname: `/schedules/${SCHEDULE_ID}` });
    expect(await screen.findByText('Active')).toBeInTheDocument();
    cleanup();
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout'],
      shouldAdvanceTime: true,
    });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date('2030-01-07T07:59:00.000Z'));
    renderWithRuntime({ pathname: `/schedules/${SCHEDULE_ID}` });

    expect(await screen.findByText('Active')).toBeInTheDocument();
    const readsBeforeTerm = reads;

    // The term is a minute away: the re-read comes a few seconds after it, not before
    await vi.advanceTimersByTimeAsync(59_000);
    expect(reads).toBe(readsBeforeTerm);
    await vi.advanceTimersByTimeAsync(7_000);

    expect(await screen.findByText('Paused')).toBeInTheDocument();
    expect(
      screen.getByText(
        /The conversation “Conversation” was deleted, so the schedule is paused/,
      ),
    ).toBeInTheDocument();
  });
});
