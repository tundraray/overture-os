// chat-scheduling / web - the consent of «Full access» in the schedule dialog and the schedule card of the feed (RTL + MSW).
// UXRD: docs/features/chat-scheduling/uxrd.md v1.2 (SP-04, CS-01, CS-02). Design Doc: design-web.md (KD-1, KD-2, KD-3, KD-5).
//
// Not tested here: the server's own refusal of `full` without `consent` and the drop of full access by a chat change
// (apps/api chat-scheduling), the rule field (schedule-rule-field.test.ts).

import { render, screen, waitFor, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import {
  ScheduleViewSchema,
  type ScheduleBody,
  type ScheduleView,
} from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ShellServicesContext } from '@/features/shell/shell-actions';
import {
  feedViewOf,
  toFeed,
  type ScheduleCardPartData,
} from '@/features/chat/feed/to-feed';
import { createShellServices } from '@/features/shell/shell-services';
import { conversationView, historyEntry } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { ScheduleCard } from './schedule-card';
import { ScheduleDialog, type ScheduleDialogMode } from './schedule-dialog';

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
  // Catches: a schedule saved with full access without the employee's tick, by the button or by Enter in a field; a body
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

/** The schedule card the feed draws for a `manage_schedule` call with this result text. */
function cardOfResult(text: string): ScheduleCardPartData {
  const call = { callId: 'c1', tool: 'manage_schedule', server: null };
  const messages = toFeed(
    feedViewOf(
      conversationView({
        entries: [
          historyEntry({ kind: 'task', seq: 1 }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: {
              text: '',
              toolCalls: [
                {
                  ...call,
                  args: { action: 'change', id: 's-1' },
                  state: 'done',
                },
              ],
            },
          }),
          historyEntry({
            kind: 'tool_result',
            seq: 3,
            content: { ...call, args: {}, outcome: 'success', text },
          }),
        ],
      }),
    ),
    null,
    [],
  );
  const part = messages.find((message) => message.id === 'schedule-c1')
    ?.content?.[0];
  if (typeof part !== 'object' || !('data' in part))
    throw new Error('the feed drew no schedule card');
  return part.data as ScheduleCardPartData;
}

describe('ScheduleCard (CS-01, CS-02)', () => {
  // KD-1, KD-2, AC-04.4. Catches: a chat change that silently took full access away (the result's `Access: full -> read`
  //   line never reaches the card); a deleted schedule shown as a live card whose «Open» opens an empty dialog or
  //   an error.
  it('the result line of dropped full access shows the notice; a schedule that answers 404 reads «Schedule deleted» with «Open» unavailable', async () => {
    let reads = 0;
    let exists = true;
    server.use(
      http.get(`${API}/api/schedules/s-1`, () => {
        reads += 1;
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
    const live = render(<ScheduleCard {...dropped} />, { wrapper: Services });
    const card = within(
      await screen.findByRole('group', {
        name: 'Schedule “Payments summary”',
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
    render(
      <ScheduleCard {...cardOfResult('Schedule s-1: Payments summary')} />,
      { wrapper: Services },
    );
    expect(await screen.findByText('Schedule deleted')).toBeInTheDocument();
    expect(screen.queryByText(/^Full access removed/)).toBeNull();
    const open = screen.getByRole('button', { name: /Open the schedule/ });
    expect(open).toHaveAttribute('aria-disabled', 'true');
    expect(open).toHaveAccessibleDescription('Schedule deleted');
    const readsBefore = reads;
    await user.click(open);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reads).toBe(readsBefore);
  });
});
