import { undo } from '@milkdown/kit/prose/history';
import { describe, expect, it, vi } from 'vitest';
import { createEditDrafts, type EditDrafts } from '@/lib/shell/edit-drafts';
import { createLeaveGuard, type LeaveGuard } from '@/lib/shell/leave-guard';
import { openEditor, typeAfter } from '@/test/document-edits';

const PLAN = 'document:t1:1';
const NOTES = 'document:t1:2';
/** Both drafts on the version they were opened at. */
const AS_OPENED = { [PLAN]: 3, [NOTES]: 3 };

const start = async (
  drafts: EditDrafts,
  key: string,
  markdown = 'Saved text\n',
  baseVersion = 3,
): Promise<void> =>
  drafts.start(key, {
    editor: await openEditor(markdown),
    baseVersion,
    title: key,
  });

const viewOf = (drafts: EditDrafts, key: string) =>
  drafts.getState().drafts[key].editor.view;

const type = (drafts: EditDrafts, key: string): void =>
  typeAfter(viewOf(drafts, key), 'Saved text', ', edited');

const undoIn = (drafts: EditDrafts, key: string): void => {
  const view = viewOf(drafts, key);
  undo(view.state, view.dispatch);
};

/** The draft's text goes to the server and comes back saved as `version`. */
const save = (drafts: EditDrafts, key: string, version: number): void => {
  const text = drafts.getState().drafts[key].editor.markdown();
  drafts.setSaving(key, true);
  drafts.saved(key, { text, version });
};

/** The tab body of the document unmounts. */
const closeTab = (drafts: EditDrafts, key: string): void => drafts.show(key)();

/** The user's «Leave without saving» to the question about `key`, or about everything held. */
async function leave(guard: LeaveGuard, key?: string): Promise<void> {
  const answer = guard.confirmLeave(key);
  guard.answer(true);
  await answer;
}

type Outcome = {
  /** The remaining drafts with their editors' text. */
  texts: Record<string, string>;
  /** The remaining drafts with their base versions. */
  versions: Record<string, number>;
  /** The keys `leaveGuard` holds. */
  held: string[];
  /** The keys with a cancelled edit; none when left out. */
  cancelled?: string[];
  /** The editors that no longer live. */
  destroyed: string[];
};

/** Each row drives fresh stores with real editors. */
const cases: Array<
  [
    title: string,
    run: (drafts: EditDrafts, guard: LeaveGuard) => Promise<void> | void,
    expected: Outcome,
  ]
> = [
  [
    'an opened document is not changed and asks nothing',
    () => {},
    {
      texts: { [PLAN]: 'Saved text\n', [NOTES]: 'Saved text\n' },
      versions: AS_OPENED,
      held: [],
      destroyed: [],
    },
  ],
  [
    'a changed document is held under the tab key and outlives its tab body',
    (drafts) => {
      type(drafts, PLAN);
      closeTab(drafts, PLAN);
    },
    {
      texts: { [PLAN]: 'Saved text, edited\n', [NOTES]: 'Saved text\n' },
      versions: AS_OPENED,
      held: [PLAN],
      destroyed: [],
    },
  ],
  [
    'undo back to the saved text releases the hold while the tab body is open',
    (drafts) => {
      type(drafts, PLAN);
      undoIn(drafts, PLAN);
    },
    {
      texts: { [PLAN]: 'Saved text\n', [NOTES]: 'Saved text\n' },
      versions: AS_OPENED,
      held: [],
      destroyed: [],
    },
  ],
  [
    'undo back to the saved text: released, and nothing to keep without the tab body',
    (drafts) => {
      type(drafts, PLAN);
      undoIn(drafts, PLAN);
      closeTab(drafts, PLAN);
    },
    {
      texts: { [NOTES]: 'Saved text\n' },
      versions: { [NOTES]: 3 },
      held: [],
      destroyed: [PLAN],
    },
  ],
  [
    '«leave» by key destroys only that edit',
    async (drafts, guard) => {
      type(drafts, PLAN);
      type(drafts, NOTES);
      await leave(guard, PLAN);
    },
    {
      texts: { [NOTES]: 'Saved text, edited\n' },
      versions: { [NOTES]: 3 },
      held: [NOTES],
      destroyed: [PLAN],
    },
  ],
  [
    '«leave» without a key destroys every changed edit',
    async (drafts, guard) => {
      type(drafts, PLAN);
      await leave(guard);
    },
    {
      texts: { [NOTES]: 'Saved text\n' },
      versions: { [NOTES]: 3 },
      held: [],
      destroyed: [PLAN],
    },
  ],
  [
    'a saved text asks nothing, and undo still goes back past the save',
    (drafts, guard) => {
      type(drafts, PLAN);
      save(drafts, PLAN, 4);
      expect(guard.getState().held).toEqual([]);
      undoIn(drafts, PLAN);
    },
    {
      texts: { [PLAN]: 'Saved text\n', [NOTES]: 'Saved text\n' },
      versions: { [PLAN]: 4, [NOTES]: 3 },
      held: [PLAN],
      destroyed: [],
    },
  ],
  [
    'a save answered after the tab was closed and opened again keeps the editor',
    (drafts) => {
      type(drafts, PLAN);
      drafts.setSaving(PLAN, true);
      closeTab(drafts, PLAN);
      drafts.show(PLAN);
      drafts.saved(PLAN, { text: 'Saved text, edited\n', version: 4 });
    },
    {
      texts: { [PLAN]: 'Saved text, edited\n', [NOTES]: 'Saved text\n' },
      versions: { [PLAN]: 4, [NOTES]: 3 },
      held: [],
      destroyed: [],
    },
  ],
  [
    "undo after the agent's text takes back the user's last action, not the agent's",
    (drafts, guard) => {
      type(drafts, PLAN);
      save(drafts, PLAN, 4);
      drafts.refresh(PLAN, {
        text: 'Agent intro\n\nSaved text, edited\n\nAgent end\n',
        version: 5,
      });
      expect(guard.getState().held).toEqual([]);
      undoIn(drafts, PLAN);
    },
    {
      texts: {
        [PLAN]: 'Agent intro\n\nSaved text\n\nAgent end\n',
        [NOTES]: 'Saved text\n',
      },
      versions: { [PLAN]: 5, [NOTES]: 3 },
      held: [PLAN],
      destroyed: [],
    },
  ],
  [
    'a read that is not newer, or comes under an edit, leaves the text',
    (drafts) => {
      type(drafts, PLAN);
      drafts.refresh(PLAN, { text: 'Agent text\n', version: 9 });
      drafts.refresh(NOTES, { text: 'Older text\n', version: 2 });
    },
    {
      texts: { [PLAN]: 'Saved text, edited\n', [NOTES]: 'Saved text\n' },
      versions: AS_OPENED,
      held: [PLAN],
      destroyed: [],
    },
  ],
  [
    'an edit started anew takes the place of the changed one',
    async (drafts) => {
      type(drafts, PLAN);
      await start(drafts, PLAN, 'Agent text\n');
    },
    {
      texts: { [NOTES]: 'Saved text\n', [PLAN]: 'Agent text\n' },
      versions: AS_OPENED,
      held: [],
      destroyed: [PLAN],
    },
  ],
  [
    'a cancelled edit holds nothing and outlives its tab body',
    async (drafts, guard) => {
      type(drafts, PLAN);
      drafts.cancel(PLAN);
      expect(guard.getState().held).toEqual([]);
      await start(drafts, PLAN);
      closeTab(drafts, PLAN);
    },
    {
      texts: { [NOTES]: 'Saved text\n' },
      versions: { [NOTES]: 3 },
      held: [],
      cancelled: [PLAN],
      destroyed: [],
    },
  ],
  [
    'an edit brought back over a newer text keeps its own version and undo steps',
    async (drafts, guard) => {
      type(drafts, PLAN);
      drafts.cancel(PLAN);
      await start(drafts, PLAN, 'Agent text\n', 4);
      drafts.refresh(PLAN, { text: 'Newer agent text\n', version: 5 });
      const opened = viewOf(drafts, PLAN);
      drafts.bringBack(PLAN);
      await vi.waitFor(() => expect(opened.isDestroyed).toBe(true));
      undoIn(drafts, PLAN);
      expect(guard.getState().held).toEqual([]);
      type(drafts, PLAN);
    },
    {
      texts: { [NOTES]: 'Saved text\n', [PLAN]: 'Saved text, edited\n' },
      versions: AS_OPENED,
      held: [PLAN],
      destroyed: [],
    },
  ],
  [
    'a new edit under the key destroys the cancelled one',
    async (drafts) => {
      type(drafts, PLAN);
      drafts.cancel(PLAN);
      await start(drafts, PLAN);
      type(drafts, PLAN);
    },
    {
      texts: { [NOTES]: 'Saved text\n', [PLAN]: 'Saved text, edited\n' },
      versions: AS_OPENED,
      held: [PLAN],
      destroyed: [PLAN],
    },
  ],
];

describe('editDrafts', () => {
  it.each(cases)('%s', async (_title, run, expected) => {
    const guard = createLeaveGuard();
    const drafts = createEditDrafts({ leaveGuard: guard });
    await start(drafts, PLAN);
    await start(drafts, NOTES);
    drafts.show(PLAN);
    drafts.show(NOTES);
    const views = Object.entries(drafts.getState().drafts).map(
      ([key, { editor }]) => ({ key, view: editor.view }),
    );

    await run(drafts, guard);

    const { drafts: left, cancelled } = drafts.getState();
    const texts = Object.fromEntries(
      Object.entries(left).map(([key, { editor }]) => [key, editor.markdown()]),
    );
    const versions = Object.fromEntries(
      Object.entries(left).map(([key, { baseVersion }]) => [key, baseVersion]),
    );
    expect({
      texts,
      versions,
      held: guard.getState().held.map((edit) => edit.key),
      cancelled: Object.keys(cancelled),
    }).toEqual({
      texts: expected.texts,
      versions: expected.versions,
      held: expected.held,
      cancelled: expected.cancelled ?? [],
    });
    // An editor takes a moment to go.
    await vi.waitFor(() =>
      expect(
        views.filter(({ view }) => view.isDestroyed).map(({ key }) => key),
      ).toEqual(expected.destroyed),
    );
  });
});
