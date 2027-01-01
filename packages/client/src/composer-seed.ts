import { z } from 'zod';
import { createStore, type StoreApi } from 'zustand/vanilla';

import {
  ChipRecordSchema,
  FileSummarySchema,
  sameMentionRef,
  type ChipRecord,
  type CliChoice,
  type CurrentUser,
  type FileSummary,
  type MentionRef,
  type ModelChoice,
} from '@overture-os/contracts';

import {
  CliChipSchema,
  PillSchema,
  TEST_RUN_ACTION,
  withChips,
  withPills,
  type CliChip,
  type Pill,
  type SeedChip,
} from './composer-choices';
import type {
  ComposerAttachment,
  ComposerFileState,
  FileRefusal,
} from './composer-files';

/** The composer of a new conversation outside projects (`/`). */
export const NEW_THREAD_TARGET = 'new';

/** The dialog that sends one message to the selected conversations: one draft, whatever the selection. */
export const SELECTED_TARGET = 'selected';

/** A conversation id, `NEW_THREAD_TARGET`, a project's new chat (`projectTarget`) or `SELECTED_TARGET`. */
export type SeedTarget = string;

export type ComposerFile = ComposerAttachment & {
  /** Cancels the upload. */
  upload: AbortController;
  /** The upload's end: the server's summary, or its failure; a message waiting for the file awaits it. */
  outcome: Promise<FileSummary>;
};

/** The tile with its upload moved on to `state`. */
export const withState = (
  { key, file, upload, outcome }: ComposerFile,
  state: ComposerFileState,
): ComposerFile => ({ key, file, upload, outcome, ...state });

/** `added` after `files`; a tile already there stays once — a returned message's tiles may come back by two paths. */
const joined = (
  files: readonly ComposerFile[],
  added: readonly ComposerFile[],
): ComposerFile[] => [
  ...files,
  ...added.filter((tile) => !files.some((file) => file.key === tile.key)),
];

const QuoteSchema = z.object({ text: z.string(), messageId: z.string() });

/** The quote over a field: the library's `QuoteInfo`, kept with the field's draft. */
export type FieldQuote = z.infer<typeof QuoteSchema>;

export type ComposerSeedState = {
  /** The text of each target's field as the user left it. */
  typed: ReadonlyMap<SeedTarget, string>;
  /**
   * The quote over each target's field: as the user left it, or the one a branch of
   * "Ask aside" waits with until its field opens.
   */
  quotes: ReadonlyMap<SeedTarget, FieldQuote>;
  /** The chips of each target's composer in the order they were put; a target without any has no entry. */
  chips: ReadonlyMap<SeedTarget, readonly SeedChip[]>;
  /** The pills of each target's field, after its chips. */
  pills: ReadonlyMap<SeedTarget, readonly Pill[]>;
  /** Template text not yet taken by the target's composer. */
  texts: ReadonlyMap<SeedTarget, string>;
  /** Text waiting for the target's field to put it after what is there. */
  appended: ReadonlyMap<SeedTarget, string>;
  /** The model and level chosen before the first message; it goes with that message. */
  choices: ReadonlyMap<SeedTarget, ModelChoice>;
  /** The folder a new chat with a CLI starts in, chosen outside a project; the path never leaves the computer. */
  folders: ReadonlyMap<SeedTarget, string>;
  /** The CLI's model and level chosen for a new chat; a target without any works as the CLI is set. */
  cliChoices: ReadonlyMap<SeedTarget, CliChoice>;
  /** Targets whose next message goes in plan mode, «Agree on steps first». */
  plans: ReadonlySet<SeedTarget>;
  /** The files of each target's composer, in the order they were attached. */
  files: ReadonlyMap<SeedTarget, readonly ComposerFile[]>;
  /** The refusal line under each target's composer, until the next «attach» or send. */
  refusals: ReadonlyMap<SeedTarget, FileRefusal>;
};

/**
 * Carries record chips and a template text to a conversation's composer. The text
 * is taken once, when the composer appears; a chip stays until an accepted send, «✕» or a seed that replaces it.
 */
export type ComposerSeed = StoreApi<ComposerSeedState> & {
  /** A record joins the target's records, the action or a CLI replaces every chip, a seed without either drops them; the text becomes the seed's. */
  put: (target: SeedTarget, seed: Seed) => void;
  /** The template text of `target`, once; `null` when there is none or it was already taken. */
  takeText: (target: SeedTarget) => string | null;
  /** The text waits to go after the draft of the target's field, and after a text already waiting; nothing else changes. */
  append: (target: SeedTarget, text: string) => void;
  /** The text waiting to go after the target's draft, once; `null` when there is none. */
  takeAppended: (target: SeedTarget) => string | null;
  /** The chip goes: its «✕», Backspace in the empty field, or a send took it; a chip put again since then is new and stays. */
  removeChip: (target: SeedTarget, chip: SeedChip) => void;
  /** The target's model choice becomes `choice`; `null` drops it once the first message is accepted. */
  choose: (target: SeedTarget, choice: ModelChoice | null) => void;
  /** The folder of the target's new chat with a CLI becomes `folder`; `null` drops it. */
  chooseFolder: (target: SeedTarget, folder: string | null) => void;
  /** The CLI's model and level of the target's new chat become `choice`; `null` drops them. */
  chooseCli: (target: SeedTarget, choice: CliChoice | null) => void;
  /** Turns plan mode of the target's next message on or off; an accepted send turns it off. */
  setPlan: (target: SeedTarget, on: boolean) => void;
  /** The conversation `from` is gone: its chips, pills, untaken texts, plan mode and files go to `to`. */
  move: (from: SeedTarget, to: SeedTarget) => void;
  /** Puts files after the target's own: new tiles, or the tiles of a message that did not go; a tile already there stays once. */
  addFiles: (target: SeedTarget, files: readonly ComposerFile[]) => void;
  /** The upload of the tile `key` moved on; a tile already taken or removed stays gone. */
  updateFile: (
    target: SeedTarget,
    key: string,
    state: ComposerFileState,
  ) => void;
  /** The tile `key` goes: its upload stops (×, or the server refused the file). */
  removeFile: (target: SeedTarget, key: string) => void;
  /** Puts pills after the target's own: a choice in the `@` list, or the pills of a message that did not go. */
  addPills: (target: SeedTarget, pills: readonly Pill[]) => void;
  /** The pill of `ref` goes: its «✕», or Backspace in the empty field. */
  removePill: (target: SeedTarget, ref: MentionRef) => void;
  /** The target's pills, once: a send takes them with the chips. */
  takePills: (target: SeedTarget) => readonly Pill[];
  /** The target's refusal line becomes `refusal`; `null` drops it. */
  refuse: (target: SeedTarget, refusal: FileRefusal | null) => void;
  /** The target's files, once: a send takes them, the field is left without tiles and the refusal line goes. */
  takeFiles: (target: SeedTarget) => readonly ComposerFile[];
  /**
   * The target's field opened: its saved value fills only what the target lacks in memory, and
   * from now on the target is saved after every change. Returns the text the empty field takes — the one in memory, or
   * else the saved one — and `null` while a template text waits or the user is not read yet.
   */
  open: (target: SeedTarget) => string | null;
  /**
   * The field of the conversation list's item `itemId` now belongs to `target`; true when it still holds the draft of
   * another target, which the target's own replaces.
   */
  takeField: (itemId: string, target: SeedTarget) => boolean;
  /** The text of the target's field changed. */
  type: (target: SeedTarget, text: string) => void;
  /** The quote over the target's field changed; `undefined` — it went. */
  quote: (target: SeedTarget, quote: FieldQuote | undefined) => void;
  /** Counts `work` as a message on its way: until it ends, the message may come back to its field. */
  sending: <T>(work: Promise<T>) => Promise<T>;
  /** Resolves once no message is on its way: each one was accepted or is in the draft of its field again. */
  settled: () => Promise<void>;
  /** Whether the chip came back from a saved field rather than being put: it is not announced again. */
  isSavedChip: (chip: SeedChip) => boolean;
};

/** At most one of `record`, `action` and `cli`; a seed without any drops the chips. A `quote` replaces the field's one. */
type Seed = {
  record?: ChipRecord;
  action?: typeof TEST_RUN_ACTION;
  cli?: CliChip;
  text?: string;
  quote?: FieldQuote;
};

/** `added` after `text` with an empty line between them; alone when there is no text. */
export const afterText = (text: string | undefined, added: string): string =>
  text === undefined || text === '' ? added : `${text}\n\n${added}`;

/** Whether the field already has the text of a message that came back: alone, or before what was typed after it. */
export const holdsText = (field: string, text: string): boolean =>
  field === text || field.startsWith(`${text}\n`);

/** A field with the text of a message that came back: what was typed meanwhile stays after it. */
export const beforeText = (text: string, field: string): string =>
  [text, field].filter((part) => part !== '').join('\n');

function without<V>(
  map: ReadonlyMap<SeedTarget, V>,
  key: SeedTarget,
): Map<SeedTarget, V> {
  const next = new Map(map);
  next.delete(key);
  return next;
}

function withEntry<V>(
  map: ReadonlyMap<SeedTarget, V>,
  key: SeedTarget,
  value: V | undefined,
): Map<SeedTarget, V> {
  const next = without(map, key);
  if (value !== undefined) next.set(key, value);

  return next;
}

const SavedFieldSchema = z.object({
  text: z.string(),
  quote: QuoteSchema.nullable(),
  chips: z.array(
    z.union([
      ChipRecordSchema,
      z.object({ action: z.literal(TEST_RUN_ACTION) }),
      CliChipSchema,
    ]),
  ),
  pills: z.array(PillSchema),
  files: z.array(FileSummarySchema),
});

type SavedField = z.infer<typeof SavedFieldSchema>;

const EMPTY_FIELD: SavedField = {
  text: '',
  quote: null,
  chips: [],
  pills: [],
  files: [],
};

const DRAFT_KEY = 'aos_composer:';

/** Whether a `localStorage` key holds a draft, whoever wrote it. */
export const isDraftKey = (key: string): boolean => key.startsWith(DRAFT_KEY);

/** The user's own key per target (composer-context, Contract «Черновик в localStorage»). */
const fieldStorageKey = (userId: string, target: SeedTarget): string =>
  `${DRAFT_KEY}${userId}:${target}`;

/** A saved value as a field, or why it does not parse: such a value reads as an empty field. */
function parseSavedField(
  raw: string | null,
): { field: SavedField } | { invalid: string } {
  if (raw === null) return { field: EMPTY_FIELD };

  let json: unknown;

  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { invalid: `not JSON: ${String(error)}` };
  }

  const parsed = SavedFieldSchema.safeParse(json);
  return parsed.success
    ? { field: parsed.data }
    : { invalid: parsed.error.message };
}

/** A tile of a file the server already has, so its summary is all there is: of a saved field, or added past the field. */
export const uploadedTile = (summary: FileSummary): ComposerFile => ({
  key: crypto.randomUUID(),
  file: new File([], summary.name, { type: summary.mediaType }),
  upload: new AbortController(),
  outcome: Promise.resolve(summary),
  status: 'uploaded',
  summary,
});

/** What a target's field holds to save: its text, quote, chips, pills and only the uploaded tiles (Invariant 1). */
const fieldOf = (state: ComposerSeedState, target: SeedTarget): SavedField => ({
  text: state.typed.get(target) ?? '',
  quote: state.quotes.get(target) ?? null,
  chips: [...(state.chips.get(target) ?? [])],
  pills: [...(state.pills.get(target) ?? [])],
  files: (state.files.get(target) ?? []).flatMap((tile) =>
    tile.status === 'uploaded' ? [tile.summary] : [],
  ),
});

const isEmptyField = ({
  text,
  quote,
  chips,
  pills,
  files,
}: SavedField): boolean =>
  text === '' &&
  quote === null &&
  chips.length === 0 &&
  pills.length === 0 &&
  files.length === 0;

const fieldChanged = (
  next: ComposerSeedState,
  prev: ComposerSeedState,
  target: SeedTarget,
): boolean =>
  next.typed.get(target) !== prev.typed.get(target) ||
  next.quotes.get(target) !== prev.quotes.get(target) ||
  next.chips.get(target) !== prev.chips.get(target) ||
  next.pills.get(target) !== prev.pills.get(target) ||
  next.files.get(target) !== prev.files.get(target);

type ComposerSeedDeps = {
  /** The signed-in user: the field is saved under their id, and neither read nor written until they are read. */
  currentUser: { getState: () => { user: Pick<CurrentUser, 'id'> | null } };
  logger: {
    warn(message: string, fields: Record<string, unknown>): void;
  };
};

/** The text of the field after the conversation's text moved into it. */
function movedText(text: string, there: string): string {
  // The conversation's field may have opened with the text before the move.
  return holdsText(there, text) ? there : beforeText(text, there);
}

/** The text a field opens with: what is typed in it, else what was saved. */
function openedText(
  typed: ReadonlyMap<SeedTarget, string>,
  target: SeedTarget,
  saved: string | undefined,
) {
  return typed.has(target) ? typed.get(target) : saved;
}

/**
 * Besides the seed, the content of every opened field — text, quote, chips, pills and uploaded tiles — is written
 * whole to the
 * user's `localStorage` key of its target after every change (shell-store pattern,
 * «Исключение»); an empty field removes the key.
 */
export function createComposerSeed({
  currentUser,
  logger,
}: ComposerSeedDeps): ComposerSeed {
  const store = createStore<ComposerSeedState>()(() => ({
    typed: new Map(),
    quotes: new Map(),
    chips: new Map(),
    pills: new Map(),
    texts: new Map(),
    appended: new Map(),
    choices: new Map(),
    folders: new Map(),
    cliChoices: new Map(),
    plans: new Set(),
    files: new Map(),
    refusals: new Map(),
  }));

  const { getState: get, setState: set } = store;
  /** Targets whose field opened: only they are saved, so a seed put before its field reads the key loses nothing. */
  const opened = new Set<SeedTarget>();
  /** Whose draft each item's field holds: new chats share one, and a conversation being created keeps it. */
  const fieldOwners = new Map<string, SeedTarget>();
  const savedChips = new WeakSet<SeedChip>();
  const outgoing = new Set<Promise<unknown>>();
  const userId = (): string | null => currentUser.getState().user?.id ?? null;

  const read = (user: string, target: SeedTarget): SavedField => {
    let raw: string | null;

    try {
      raw = window.localStorage.getItem(fieldStorageKey(user, target));
    } catch (error) {
      logger.warn('[web-feed] saved composer unreadable', {
        target,
        error: String(error),
      });

      return EMPTY_FIELD;
    }

    const parsed = parseSavedField(raw);
    if ('field' in parsed) return parsed.field;

    // The saved text never goes to the log: only why it was dropped.
    logger.warn('[web-feed] saved composer dropped', {
      target,
      reason: parsed.invalid,
    });

    return EMPTY_FIELD;
  };

  const write = (user: string, target: SeedTarget, field: SavedField): void => {
    const key = fieldStorageKey(user, target);

    try {
      if (isEmptyField(field)) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify(field));
    } catch (error) {
      // A full or blocked storage: the field keeps working for this tab session.
      logger.warn('[web-feed] composer not saved', {
        target,
        error: String(error),
      });
    }
  };

  store.subscribe((next, prev) => {
    const user = userId();
    if (user === null) return;

    for (const target of opened) {
      if (fieldChanged(next, prev, target)) {
        write(user, target, fieldOf(next, target));
      }
    }
  });

  return Object.assign(store, {
    put: (
      target: SeedTarget,
      { record, action, cli, text, quote }: Seed,
    ): void => {
      const { chips, texts, quotes, cliChoices, pills, plans } = get();

      const chip =
        record ?? cli ?? (action === undefined ? undefined : { action });

      set({
        chips: withEntry(
          chips,
          target,
          chip === undefined
            ? undefined
            : withChips(chips.get(target) ?? [], [chip]),
        ),
        // Each CLI has models of its own and takes neither mentions nor plan mode.
        ...(cli !== undefined && {
          cliChoices: without(cliChoices, target),
          pills: without(pills, target),
          plans: new Set([...plans].filter((other) => other !== target)),
        }),
        texts: withEntry(texts, target, text),
        quotes: quote === undefined ? quotes : withEntry(quotes, target, quote),
      });
    },
    takeText: (target: SeedTarget): string | null => {
      const { texts } = get();
      const text = texts.get(target);
      if (text === undefined) return null;

      set({ texts: without(texts, target) });
      return text;
    },
    append: (target: SeedTarget, text: string): void => {
      const { appended } = get();

      set({
        appended: withEntry(
          appended,
          target,
          afterText(appended.get(target), text),
        ),
      });
    },
    takeAppended: (target: SeedTarget): string | null => {
      const { appended } = get();
      const text = appended.get(target);
      if (text === undefined) return null;

      set({ appended: without(appended, target) });
      return text;
    },
    removeChip: (target: SeedTarget, chip: SeedChip): void => {
      const { chips } = get();
      const rest = (chips.get(target) ?? []).filter((other) => other !== chip);

      set({
        chips: withEntry(chips, target, rest.length === 0 ? undefined : rest),
      });
    },
    choose: (target: SeedTarget, choice: ModelChoice | null): void => {
      set({ choices: withEntry(get().choices, target, choice ?? undefined) });
    },
    chooseFolder: (target: SeedTarget, folder: string | null): void => {
      set({ folders: withEntry(get().folders, target, folder ?? undefined) });
    },
    chooseCli: (target: SeedTarget, choice: CliChoice | null): void => {
      set({
        cliChoices: withEntry(get().cliChoices, target, choice ?? undefined),
      });
    },
    setPlan: (target: SeedTarget, on: boolean): void => {
      const { plans } = get();
      if (plans.has(target) === on) return;

      const next = new Set(plans);
      if (on) next.add(target);
      else next.delete(target);

      set({ plans: next });
    },
    move: (from: SeedTarget, to: SeedTarget): void => {
      const { typed, quotes, chips, pills, texts, appended, plans, files } =
        get();

      const moved = appended.get(from);
      const plan = plans.has(from) || plans.has(to);
      const nextPlans = new Set(plans);
      nextPlans.delete(from);
      if (plan) nextPlans.add(to);
      // The field follows its conversation: its content is saved under `to`, and `from` is emptied.
      if (opened.has(from)) opened.add(to);

      for (const [itemId, owner] of fieldOwners) {
        if (owner === from) fieldOwners.set(itemId, to);
      }

      const text = typed.get(from);
      const there = typed.get(to) ?? '';

      set({
        typed: withEntry(
          without(typed, from),
          to,
          text === undefined ? typed.get(to) : movedText(text, there),
        ),
        quotes: withEntry(
          without(quotes, from),
          to,
          quotes.get(from) ?? quotes.get(to),
        ),
        chips: withEntry(
          without(chips, from),
          to,
          chips.has(from)
            ? withChips(chips.get(to) ?? [], chips.get(from) ?? [])
            : chips.get(to),
        ),
        pills: withEntry(
          without(pills, from),
          to,
          pills.has(from)
            ? withPills(pills.get(to) ?? [], pills.get(from) ?? [])
            : pills.get(to),
        ),
        texts: withEntry(
          without(texts, from),
          to,
          texts.get(from) ?? texts.get(to),
        ),
        appended: withEntry(
          without(appended, from),
          to,
          moved === undefined
            ? appended.get(to)
            : afterText(appended.get(to), moved),
        ),
        plans: nextPlans,
        files: withEntry(
          without(files, from),
          to,
          files.has(from)
            ? joined(files.get(to) ?? [], files.get(from) ?? [])
            : files.get(to),
        ),
      });
    },
    addFiles: (target: SeedTarget, added: readonly ComposerFile[]): void => {
      const { files } = get();

      set({
        files: withEntry(files, target, joined(files.get(target) ?? [], added)),
      });
    },
    updateFile: (
      target: SeedTarget,
      key: string,
      state: ComposerFileState,
    ): void => {
      const { files } = get();
      const current = files.get(target);
      if (current?.some((file) => file.key === key) !== true) return;

      set({
        files: withEntry(
          files,
          target,
          current.map((file) =>
            file.key === key ? withState(file, state) : file,
          ),
        ),
      });
    },
    removeFile: (target: SeedTarget, key: string): void => {
      const { files } = get();
      const current = files.get(target) ?? [];
      const removed = current.find((file) => file.key === key);
      if (removed === undefined) return;

      removed.upload.abort();
      const rest = current.filter((file) => file !== removed);

      set({
        files: withEntry(files, target, rest.length === 0 ? undefined : rest),
      });
    },
    addPills: (target: SeedTarget, added: readonly Pill[]): void => {
      if (added.length === 0) return;

      const { pills } = get();

      set({
        pills: withEntry(
          pills,
          target,
          withPills(pills.get(target) ?? [], added),
        ),
      });
    },
    removePill: (target: SeedTarget, ref: MentionRef): void => {
      const { pills } = get();

      const rest = (pills.get(target) ?? []).filter(
        (pill) => !sameMentionRef(pill.ref, ref),
      );

      set({
        pills: withEntry(pills, target, rest.length === 0 ? undefined : rest),
      });
    },
    takePills: (target: SeedTarget): readonly Pill[] => {
      const { pills } = get();
      const taken = pills.get(target) ?? [];
      if (taken.length > 0) set({ pills: without(pills, target) });

      return taken;
    },
    refuse: (target: SeedTarget, refusal: FileRefusal | null): void => {
      const { refusals } = get();
      if (refusal === null && !refusals.has(target)) return;

      set({ refusals: withEntry(refusals, target, refusal ?? undefined) });
    },
    takeFiles: (target: SeedTarget): readonly ComposerFile[] => {
      const { files, refusals } = get();
      const taken = files.get(target) ?? [];
      if (taken.length > 0 || refusals.has(target)) {
        set({
          files: without(files, target),
          refusals: without(refusals, target),
        });
      }

      return taken;
    },
    open: (target: SeedTarget): string | null => {
      const user = userId();
      if (user === null) return null;

      const saved = read(user, target);
      const { typed, quotes, chips, pills, files, texts } = get();

      // A waiting template text replaces the saved one; the field takes it through `takeText`.
      const text = texts.has(target)
        ? undefined
        : openedText(typed, target, saved.text);

      for (const chip of saved.chips) savedChips.add(chip);
      opened.add(target);

      set({
        typed: text === undefined ? typed : withEntry(typed, target, text),
        quotes:
          quotes.has(target) || saved.quote === null
            ? quotes
            : withEntry(quotes, target, saved.quote),
        chips:
          chips.has(target) || saved.chips.length === 0
            ? chips
            : withEntry(chips, target, saved.chips),
        pills:
          pills.has(target) || saved.pills.length === 0
            ? pills
            : withEntry(pills, target, saved.pills),
        files:
          files.has(target) || saved.files.length === 0
            ? files
            : withEntry(files, target, saved.files.map(uploadedTile)),
      });

      return text === undefined || text === '' ? null : text;
    },
    takeField: (itemId: string, target: SeedTarget): boolean => {
      const owner = fieldOwners.get(itemId);
      fieldOwners.set(itemId, target);
      return owner !== undefined && owner !== target;
    },
    type: (target: SeedTarget, text: string): void => {
      const { typed } = get();
      if (typed.get(target) === text) return;

      set({ typed: withEntry(typed, target, text) });
    },
    quote: (target: SeedTarget, quote: FieldQuote | undefined): void => {
      const { quotes } = get();
      if (quotes.get(target) === quote) return;

      set({ quotes: withEntry(quotes, target, quote) });
    },
    sending: <T>(work: Promise<T>): Promise<T> => {
      outgoing.add(work);
      const ended = () => void outgoing.delete(work);
      work.then(ended, ended);
      return work;
    },
    settled: async (): Promise<void> => {
      while (outgoing.size > 0) await Promise.allSettled(outgoing);
    },
    isSavedChip: (chip: SeedChip): boolean => savedChips.has(chip),
  });
}
