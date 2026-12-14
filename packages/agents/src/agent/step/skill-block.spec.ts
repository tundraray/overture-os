import { createLogger, type LogRecord } from '@overture-os/common';
import {
  READ_SKILL_TOOL,
  type RecordPin,
  type SkillVersion,
} from '@overture-os/contracts';
import { type RecordHeader } from '../../start/record-library';
import type { StepContext } from '@overture-os/runtime';

import type { HistoryEntry } from '../../session/history-entries';
import { preloadBlock, skillScriptsOf, stepSkills } from './skill-block';

// A step loads the version's pinned skills and the skills a successful `read_skill` in its history read, each at the
// version its pair names and only while the task owner's list holds its record — or while it is the task owner's draft;
// only the loaded skills' scripts become tools, and only those preloaded go into the prompt block. A pair outside the
// list — a colleague's private skill a shared agent names, one its plugin dropped, another user's draft — is left out
// and named in the log, the run goes on.
// Catches: a script tool offered before its skill was read, after a refused read, or after the skill left the list;
// a preloaded skill read past the owner's list into the prompt (its text to someone who may not see it); a skipped
// preload that leaves no trace in the log; a step that reads the list's newer version instead of the pinned one, or
// that runs a read skill's scripts at another version than the one the model read.

const OWNER = id(801);

function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

function skill(
  n: number,
  name: string,
  version = 1,
  owner: { ownerId: string | null; draft: boolean } = {
    ownerId: null,
    draft: false,
  },
): { header: RecordHeader; version: SkillVersion } {
  const versionId = id(n + 100 * version);
  return {
    header: {
      id: id(n),
      kind: 'skill',
      name,
      description: `When ${name}`,
      version,
      versionId,
      builtinKey: null,
      author: null,
      mine: true,
      shared: false,
      offerInChat: true,
    },
    version: {
      id: versionId,
      recordId: id(n),
      name,
      description: `When ${name}`,
      ...owner,
      number: version,
      kind: 'skill',
      content: {
        text: `${name} v${version} text`,
        parts: [],
        scripts: [
          {
            name: 'run',
            description: `Runs ${name} v${version}`,
            inputFields: [],
            outputFields: null,
            code: 'return 1;',
            class: 'read',
          },
        ],
      },
    },
  };
}

const PRELOADED = skill(1, 'Preloaded');
/** The same record at version 2: the list's row names it, the pair still names version 1. */
const PRELOADED_V2 = skill(1, 'Preloaded', 2);
const READ = skill(2, 'Read');
const READ_V2 = skill(2, 'Read', 2);
/** In the library, never in the owner's list: a colleague's private skill. */
const FOREIGN = skill(3, 'Foreign');
const OWN_DRAFT = skill(4, 'Own draft', 1, { ownerId: OWNER, draft: true });
const OTHER_DRAFT = skill(5, 'Other draft', 1, {
  ownerId: id(900),
  draft: true,
});
const ALL = [
  PRELOADED,
  PRELOADED_V2,
  READ,
  READ_V2,
  FOREIGN,
  OWN_DRAFT,
  OTHER_DRAFT,
];

function pin(entry: { version: SkillVersion }): RecordPin {
  return { recordId: entry.version.recordId, versionId: entry.version.id };
}

function readResult(
  entry: { version: SkillVersion },
  outcome: 'success' | 'refused',
): HistoryEntry {
  return {
    seq: 1,
    kind: 'tool_result',
    createdAt: new Date(0),
    content: {
      callId: `call-${entry.version.id}`,
      tool: READ_SKILL_TOOL,
      server: null,
      args: {},
      outcome,
      refusalReason: outcome === 'refused' ? 'record_unavailable' : null,
      refusalDetail: null,
      text: '',
      startedAt: null,
      finishedAt: null,
      sources: [],
      file: null,
      ...(outcome === 'success'
        ? {
            skill: {
              skillId: entry.version.recordId,
              versionId: entry.version.id,
            },
          }
        : {}),
    },
  };
}

describe("a step loads pinned and read skills at their pairs' versions, only while the owner may see them", () => {
  it.each<{
    case: string;
    preloaded: readonly RecordPin[];
    history: readonly HistoryEntry[];
    listed: readonly RecordHeader[];
    /** The script descriptions offered as tools: they name the version they come from. */
    scripts: readonly string[];
    /** The skills of the prompt block, by name; `null` — no block. */
    block: readonly string[] | null;
    /** The preloaded records the log names as skipped; `null` — nothing preloaded, no log line. */
    skipped: readonly string[] | null;
  }>([
    {
      case: 'nothing read yet: no script tool of a skill the model has not read',
      preloaded: [],
      history: [],
      listed: [PRELOADED.header, READ.header],
      scripts: [],
      block: null,
      skipped: null,
    },
    {
      case: 'a successful read: its scripts are tools from the next step, it is no prompt block',
      preloaded: [],
      history: [readResult(READ, 'success')],
      listed: [READ.header],
      scripts: ['Runs Read v1'],
      block: null,
      skipped: null,
    },
    {
      case: 'a read skill saved anew since: its scripts stay at the version the model read',
      preloaded: [],
      history: [readResult(READ, 'success')],
      listed: [READ_V2.header],
      scripts: ['Runs Read v1'],
      block: null,
      skipped: null,
    },
    {
      case: 'a refused read offers no script',
      preloaded: [],
      history: [readResult(READ, 'refused')],
      listed: [READ.header],
      scripts: [],
      block: null,
      skipped: null,
    },
    {
      case: 'a read skill that left the list since loses its scripts',
      preloaded: [],
      history: [readResult(READ, 'success')],
      listed: [],
      scripts: [],
      block: null,
      skipped: null,
    },
    {
      case: 'a listed preloaded skill: in the block, its scripts tools',
      preloaded: [pin(PRELOADED)],
      history: [],
      listed: [PRELOADED.header],
      scripts: ['Runs Preloaded v1'],
      block: ['Preloaded'],
      skipped: [],
    },
    {
      case: 'a pinned skill whose list row names a newer version: the pinned version loads',
      preloaded: [pin(PRELOADED)],
      history: [],
      listed: [PRELOADED_V2.header],
      scripts: ['Runs Preloaded v1'],
      block: ['Preloaded'],
      skipped: [],
    },
    {
      case: "a preloaded skill outside the owner's list: skipped with a log line, the listed one still loads",
      preloaded: [pin(FOREIGN), pin(PRELOADED)],
      history: [],
      listed: [PRELOADED.header],
      scripts: ['Runs Preloaded v1'],
      block: ['Preloaded'],
      skipped: [FOREIGN.header.id],
    },
    {
      case: 'only an unlisted preloaded skill: no block at all',
      preloaded: [pin(FOREIGN)],
      history: [],
      listed: [READ.header],
      scripts: [],
      block: null,
      skipped: [FOREIGN.header.id],
    },
    {
      case: "the task owner's draft loads though no list holds it; another user's draft is skipped",
      preloaded: [pin(OWN_DRAFT), pin(OTHER_DRAFT)],
      history: [],
      listed: [],
      scripts: ['Runs Own draft v1'],
      block: ['Own draft'],
      skipped: [OTHER_DRAFT.header.id],
    },
  ])(
    '$case',
    async ({ preloaded, history, listed, scripts, block, skipped }) => {
      const log: LogRecord[] = [];
      const ctx = {
        taskId: id(800),
        rootId: id(800),
        ownerId: OWNER,
        stepNo: 1,
        logger: createLogger({
          sinks: [{ write: (record) => log.push(record) }],
          minLevel: 'info',
        }),
      } as unknown as StepContext;
      // The library gives every version by id, as the real one does without a visibility check (KD-2).
      const library = {
        skills: async (versionIds: readonly string[]) =>
          versionIds.flatMap(
            (versionId) =>
              ALL.find((entry) => entry.version.id === versionId)?.version ??
              [],
          ),
      };

      const loaded = await stepSkills(
        { library } as never,
        preloaded,
        { entries: history, lastSeq: history.length },
        listed,
        OWNER,
      );
      const skillScripts = skillScriptsOf(ctx, loaded.loaded);
      const text = preloadBlock(ctx, preloaded, loaded);

      expect(skillScripts.map((entry) => entry.script.description)).toEqual(
        scripts,
      );
      expect(
        text === null
          ? null
          : [...text.matchAll(/## Skill "([^"]+)"/g)].map((match) => match[1]),
      ).toEqual(block);
      expect(text ?? '').not.toContain('Foreign v1 text');
      expect(text ?? '').not.toContain('v2 text');
      const [preloadLog] = log.filter(
        (record) => record.message === 'preloaded skills read',
      );
      expect(
        preloadLog === undefined
          ? null
          : (preloadLog.fields.skipped as RecordPin[]).map(
              (skippedPin) => skippedPin.recordId,
            ),
      ).toEqual(skipped);
    },
  );
});
