// chat-scheduling / web - the consent of «Full access» in the schedule dialog and the schedule card of the feed (RTL + MSW).
// UXRD: docs/features/chat-scheduling/uxrd.md v1.2 (SP-04, CS-01, CS-02). Design Doc: design-web.md (KD-1, KD-2, KD-3, KD-5).
//
// Not tested here: the server's own refusal of `full` without `consent` and the drop of full access by a chat change
// (apps/api chat-scheduling), the rule field (schedule-rule-field.test.ts).

import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@/test/render';
import userEvent from '@testing-library/user-event';
import {
  ScheduleViewSchema,
  type ScheduleBody,
  type ScheduleView,
} from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@overture-os/ui';
import { FeedProvider } from '@/features/chat/feed/feed-context';
import { createFeedStore } from '@/features/chat/feed/feed-store';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import {
  PanelTabs,
  type PanelData,
} from '@/features/shell/workspace/panel-tabs';
import { createAnnouncerStore } from '@/lib/live/announcer-store';
import type { Resource } from '@/hooks/use-resource';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import {
  feedViewOf,
  scheduleCardOf,
  type ScheduleCardData,
} from '@/features/chat/feed/to-feed';
import { createShellServices } from '@/features/shell/create-shell-services';
import { historyEntry } from '@overture-os/contracts/testing';
import { conversationView } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { ScheduleCard, ScheduleTab } from './schedule-card';
import { ScheduleDialog, type ScheduleDialogMode } from './schedule-dialog';
import { useReloadAfterTerm } from './schedule-parts';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn() }),
}));

const API = 'http://api.test';

const schedule = (overrides: Partial<ScheduleView>): ScheduleView =>
  ScheduleViewSchema.parse({
    id: 's-1',
    name: 'Payments summary',
    instruction: 'Collect the overnight errors',
    rule: { kind: 'daily', time: '09:00' },
    timeZone: 'Europe/Berlin',
    target: 'new_conversation',
    createdAt: '2030-01-04T10:00:00.000Z',
    agent: null,
    conversation: null,
    state: 'active',
    pausedBecause: null,
    nextRunAt: '2030-01-07T08:00:00.000Z',
    lastRun: null,
    access: 'read',
    ...overrides,
  } satisfies ScheduleView);

function Services({ children }: { children: ReactNode }) {
  return (
    <ShellServicesContext.Provider value={createShellServices()}>
      {children}
    </ShellServicesContext.Provider>
  );
}

describe('ScheduleDialog — the consent of «Full access» (KD-3, AC-04.3)', () => {
  // Catches: a schedule saved with full access without the user's tick, by the button or by Enter in a field; a body
  //   without `consent: true` (the server refuses it); a tick remembered from the last save, so the next edit of a
  //   full-access schedule goes through with no consent given.
  it('«Full access» is not saved without the tick, by click or by Enter; the tick sends `consent: true`; a reopened dialog has it empty', async () => {
    const bodies: ScheduleBody[] = [];
    server.use(
      http.post(`${API}/api/schedules`, async ({ request }) => {
        const body = (await request.json()) as ScheduleBody;
        bodies.push(body);
        return HttpResponse.json(schedule({ access: body.access }));
      }),
      // The rule field's «next run» line.
      http.post(`${API}/api/schedules/next-run`, () =>
        HttpResponse.json({ nextRunAt: '2030-01-07T08:00:00.000Z' }),
      ),
    );
    const saved: ScheduleView[] = [];
    const dialog = (mode: ScheduleDialogMode, open = true) => (
      <ScheduleDialog
        mode={mode}
        open={open}
        onOpenChange={() => undefined}
        onSaved={(view) => saved.push(view)}
      />
    );
    const user = userEvent.setup();
    const view = render(dialog({ kind: 'create' }), { wrapper: Services });
    await user.type(
      screen.getByRole('textbox', { name: /Instruction/ }),
      'Collect the overnight errors',
    );
    await user.click(screen.getByRole('radio', { name: /Full access/ }));
    const tick = screen.getByRole('checkbox', { name: /^I understand/ });
    const create = screen.getByRole('button', { name: 'Create schedule' });

    // No tick: the button says why and neither it nor Enter sends anything; focus goes to the tick
    expect(tick).not.toBeChecked();
    expect(create).toHaveAttribute('aria-disabled', 'true');
    expect(create).toHaveAccessibleDescription(
      'To give full access, tick the consent.',
    );
    await user.click(create);
    expect(tick).toHaveFocus();
    await user.type(screen.getByRole('textbox', { name: /Name/ }), '{Enter}');
    expect(tick).toHaveFocus();
    expect(bodies).toEqual([]);

    // The tick: the body carries the access with the consent
    await user.click(tick);
    await user.click(create);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ access: 'full', consent: true });

    // The saved full-access schedule opened again: the tick is empty and the save waits for it
    view.rerender(dialog({ kind: 'create' }, false));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    view.rerender(dialog({ kind: 'edit', schedule: saved[0] }));
    expect(screen.getByRole('radio', { name: /Full access/ })).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: /^I understand/ }),
    ).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

/** The schedule card the `manage_schedule` record reads from a successful call with this result text. */
function cardOfResult(text: string): ScheduleCardData {
  const card = scheduleCardOf({
    toolName: 'manage_schedule',
    args: { action: 'change', id: 's-1' },
    result: text,
    artifact: { server: null, outcome: 'success' },
  });
  if (card === null) throw new Error('the record read no schedule card');
  return card;
}

describe('ScheduleCard (CS-01, CS-02)', () => {
  // KD-1, KD-2, AC-04.4; feed-widgets AC-04.6. Catches: a chat change that silently took full access away (the result's
  //   `Access: full -> read` line never reaches the card); a deleted schedule shown as a live card, or one whose «Open»
  //   no longer opens its tab, which says the schedule is gone.
  it('the result line of dropped full access shows the notice; a schedule that answers 404 reads «Schedule deleted» and «Open» still opens', async () => {
    let exists = true;
    server.use(
      http.get(`${API}/api/schedules/s-1`, () => {
        return exists
          ? HttpResponse.json(schedule({}))
          : HttpResponse.json(
              {
                statusCode: 404,
                message: 'Schedule not found',
                errorCode: 'SCHEDULE_NOT_FOUND',
              },
              { status: 404 },
            );
      }),
    );
    const dropped = cardOfResult(
      'Schedule s-1: Payments summary\nAccess: full -> read',
    );
    const live = render(<ScheduleCard data={dropped} onOpen={vi.fn()} />, {
      wrapper: Services,
    });
    const card = within(
      await screen.findByRole('group', {
        name: 'Payments summary',
      }),
    );

    expect(await card.findByText(/Read only$/)).toBeInTheDocument();
    expect(card.getByText(/^Full access removed/)).toBeInTheDocument();
    expect(
      card.getByRole('button', { name: /Open the schedule/ }),
    ).not.toHaveAttribute('aria-disabled');
    live.unmount();

    // The same call without the line, on a schedule deleted since
    exists = false;
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(
      <ScheduleCard
        data={cardOfResult('Schedule s-1: Payments summary')}
        onOpen={onOpen}
      />,
      { wrapper: Services },
    );
    expect(await screen.findByText('Schedule deleted')).toBeInTheDocument();
    expect(screen.queryByText(/^Full access removed/)).toBeNull();
    const open = screen.getByRole('button', { name: /Open the schedule/ });
    expect(open).not.toHaveAttribute('aria-disabled');
    await user.click(open);
    expect(onOpen).toHaveBeenCalledWith(open, 'Payments summary');
  });
});

describe('ScheduleTab', () => {
  /** The API over these schedules: a read answers the stored one, a save changes its name. */
  function serveSchedules(...initial: ScheduleView[]) {
    const stored = new Map(initial.map((view) => [view.id, view]));
    let reads = 0;
    server.use(
      http.get(`${API}/api/schedules/:id`, ({ params }) => {
        reads += 1;
        return HttpResponse.json(stored.get(String(params['id'])));
      }),
      http.put(`${API}/api/schedules/:id`, async ({ params, request }) => {
        const { name } = (await request.json()) as ScheduleBody;
        const id = String(params['id']);
        stored.set(id, schedule({ id, name }));
        return HttpResponse.json(stored.get(id));
      }),
      http.post(`${API}/api/schedules/next-run`, () =>
        HttpResponse.json({ nextRunAt: '2030-01-07T08:00:00.000Z' }),
      ),
    );
    return { stored, reads: () => reads };
  }

  const nameField = () => screen.findByRole('textbox', { name: /Name/ });

  // Catches: the form of the schedule just saved staying under another schedule's pill, where "Save" writes it.
  it('the tab of another schedule shows its own values after a save in the first', async () => {
    serveSchedules(
      schedule({ id: 's-1', name: 'Payments summary' }),
      schedule({ id: 's-2', name: 'Night errors' }),
    );
    const services = createShellServices();
    services.panel.open('t1', {
      kind: 'schedule',
      scheduleId: 's-2',
      name: 'Second',
    });
    services.panel.showThread('t1', 't1');
    services.panel.open('t1', {
      kind: 'schedule',
      scheduleId: 's-1',
      name: 'First',
    });
    const ready = <T,>(value: T): Resource<T> => ({
      status: 'ready',
      data: value,
      error: undefined,
      reload: vi.fn(),
    });
    const data: PanelData = {
      threadId: 't1',
      chatTasks: {
        rootAgentId: null,
        tabShown: false,
        tasks: ready({ tasks: [], delegations: [] }),
      },
      documents: ready({ documents: [] }),
      run: null,
      focus: null,
    };
    render(
      <ShellServicesContext.Provider value={services}>
        <TooltipProvider>
          <PanelTabs data={data} onHide={vi.fn()} />
        </TooltipProvider>
      </ShellServicesContext.Provider>,
    );
    const user = userEvent.setup();
    const name = await nameField();
    expect(name).toHaveValue('Payments summary');
    await user.clear(name);
    await user.type(name, 'Payments digest');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByRole('heading', { name: 'Payments digest' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Second' }));
    expect(await nameField()).toHaveValue('Night errors');
  });

  /** The entry of a successful agent's change of the schedule. */
  const call = (seq: number) =>
    historyEntry({
      kind: 'tool_result',
      seq,
      content: {
        callId: `c${seq}`,
        tool: 'manage_schedule',
        server: null,
        args: { action: 'change', id: 's-1' },
        outcome: 'success',
        text: 'Schedule s-1: Payments summary',
      },
    });

  /** The tab over a feed not loaded yet; the returned function puts the calls into the feed as a read of the history does. */
  function renderTab() {
    const feed = createFeedStore({
      source: { kind: 'thread', threadId: 't1' },
      // The test puts the entries into the store itself.
      api: {} as ThreadsApiClient,
      announcer: createAnnouncerStore(),
      logger: { info: vi.fn(), warn: vi.fn() },
    });
    render(
      <FeedProvider feed={feed}>
        <ScheduleTab scheduleId="s-1" onClose={vi.fn()} />
      </FeedProvider>,
      { wrapper: Services },
    );
    return (...seqs: number[]) =>
      act(() =>
        feed.setState({
          view: feedViewOf(conversationView({ entries: seqs.map(call) })),
          lastSeq: Math.max(10, ...seqs),
        }),
      );
  }

  // Catches: a tab that keeps the values from before the agent's change, so "Save" writes them back; a form that loses
  //   the user's edit when the feed loads for the first time or only older calls join it.
  it('a new successful call on the schedule brings its new values into the form; the first load and an earlier call leave the edit', async () => {
    const { stored, reads } = serveSchedules(schedule({}));
    const show = renderTab();
    const user = userEvent.setup();
    await user.type(await nameField(), ' draft');

    show(6);
    show(4, 6);
    expect(await nameField()).toHaveValue('Payments summary draft');
    expect(reads()).toBe(1);

    stored.set('s-1', schedule({ name: 'Payments at nine' }));
    show(4, 6, 11);
    await waitFor(async () =>
      expect(await nameField()).toHaveValue('Payments at nine'),
    );
  });

  // Catches: the old values saved over the agent's change when reading that change failed.
  it('a failed read of the change holds "Save" until "Try again" brings the new values', async () => {
    const { stored } = serveSchedules(schedule({}));
    const show = renderTab();
    const user = userEvent.setup();
    await nameField();
    show();

    stored.set('s-1', schedule({ name: 'Payments at nine' }));
    server.use(
      http.get(
        `${API}/api/schedules/:id`,
        () => new HttpResponse(null, { status: 500 }),
        { once: true },
      ),
    );
    show(11);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(await nameField()).toHaveValue('Payments summary');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await user.click(retry);
    await waitFor(async () =>
      expect(await nameField()).toHaveValue('Payments at nine'),
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('useReloadAfterTerm', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Catches: one failed read ending the re-reads of a schedule whose term has passed.
  it('a past term is read again after a failed read too', () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const data = {};
    const { rerender } = renderHook(
      ({ error }: { error: unknown }) =>
        useReloadAfterTerm('2020-01-01T00:00:00.000Z', { data, error }, reload),
      { initialProps: { error: undefined as unknown } },
    );
    vi.advanceTimersByTime(30_000);
    expect(reload).toHaveBeenCalledTimes(1);

    rerender({ error: new Error('offline') });
    vi.advanceTimersByTime(30_000);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
