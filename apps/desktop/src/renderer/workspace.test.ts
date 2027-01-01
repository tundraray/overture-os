import { afterEach, expect, it, vi } from 'vitest';

import { threadPath } from '@overture-os/contracts';
import { currentUser } from '@overture-os/contracts/testing';
import { sendFromSeat } from '@overture-os/ui/testing';

import { enterStorage, saveAddress } from './window-storage';
import { activeAddress } from './window-tabs';
import { closeWorkspace, openWorkspace, type Workspace } from './workspace';

const ANNA = currentUser({ id: '00000000-0000-4000-8000-000000000001' });
const BORIS = currentUser({ id: '00000000-0000-4000-8000-000000000002' });
const PLAN = `${threadPath('plan')}?filter=mine#end`;

const refused = () => Response.json({}, { status: 401 });
const accepted = () => Response.json({ messageId: 'm1' }, { status: 202 });

/** The workspace of a user already read. */
function workspaceOf(user: typeof ANNA): Workspace {
  const workspace = openWorkspace(user);
  workspace.services.currentUser.setState({ user });
  return workspace;
}

const send = (
  { services: { feeds, status, composerSeed } }: Workspace,
  threadId: string,
  text: string,
) => {
  // A conversation of this window: its feed reads no history before the send.
  status.getState().setHistory(threadId, 'ready');
  return sendFromSeat(feeds.forThread(threadId), text, {
    composerSeed,
    target: threadId,
  });
};

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

// Catches: a message lost with the session or given to another employee, and a sign-in that opens another screen than
// the one the same employee's session expired on.
it.each([
  {
    name: 'the send itself is refused',
    sent: { threadId: 'plan', texts: ['Budget'] },
    answer: refused,
    expired: true,
    next: ANNA,
    address: PLAN,
    draft: 'Budget',
  },
  {
    name: 'another request is refused while two messages of a tab off screen are on their way',
    sent: { threadId: 'other', texts: ['Budget', 'And a plan'] },
    answer: refused,
    expired: true,
    next: ANNA,
    address: PLAN,
    draft: 'And a plan\nBudget',
  },
  {
    name: 'the message on its way is accepted',
    sent: { threadId: 'other', texts: ['Budget'] },
    answer: accepted,
    expired: true,
    next: ANNA,
    address: PLAN,
    draft: null,
  },
  {
    name: 'the employee signs out',
    sent: { threadId: 'plan', texts: ['Budget'] },
    answer: refused,
    expired: false,
    next: ANNA,
    address: '/',
    draft: 'Budget',
  },
  {
    name: 'another employee signs in',
    sent: { threadId: 'plan', texts: ['Budget'] },
    answer: refused,
    expired: true,
    next: BORIS,
    address: '/',
    draft: null,
  },
])('$name', async ({ sent, answer, expired, next, address, draft }) => {
  let reply = () => {};
  const answered = new Promise<void>((resolve) => (reply = resolve));

  vi.stubGlobal('fetch', async (path: string) => {
    if (!path.endsWith('/messages')) return refused();

    await answered;
    return answer();
  });

  const workspace = workspaceOf(ANNA);
  workspace.tabs.open(threadPath('other'));
  workspace.tabs.open(PLAN);
  for (const text of sent.texts) void send(workspace, sent.threadId, text);

  const closed = closeWorkspace(workspace, { expired });
  reply();
  await closed;
  // All that a restarted app has too: the storage.
  const { tabs, services } = workspaceOf(next);

  expect(tabs.getState().tabs).toHaveLength(1);
  expect(activeAddress(tabs.getState())).toBe(address);
  expect(services.composerSeed.open(sent.threadId)).toBe(draft);
});

// Catches: the next employee at this computer gets the view, the sidebar or the tabs of the previous one, or the
// previous one returns to a screen after somebody else has signed in.
it('another employee finds nothing but drafts in the storage', () => {
  enterStorage(ANNA.id);
  const draft = `aos_composer:${ANNA.id}:plan`;
  localStorage.setItem(draft, '{}');
  const tabs = `aos_panel_tabs:${ANNA.id}:plan`;

  for (const key of ['theme', 'aos_sidebar_width', tabs]) {
    localStorage.setItem(key, 'mine');
  }

  saveAddress(PLAN);

  expect(enterStorage(BORIS.id)).toBeUndefined();

  expect(Object.keys(localStorage).sort()).toEqual([draft, 'aos_window_user']);
  expect(enterStorage(ANNA.id)).toBeUndefined();
});
