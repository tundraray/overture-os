import { createLogger } from '@overture-os/common';
import type { LogRecord } from '@overture-os/common/testing';
import {
  READ_SKILL_TOOL,
  type RecordPin,
  type SkillVersion,
} from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';
import type { StepContext } from '@overture-os/runtime';

import type { HistoryEntry } from '../../session/history-entries';
import { type RecordHeader } from '../../start/record-library';

import { skillSections, stepSkills } from './skill-block';

// A step loads the version's pinned skills and the skills a successful `read_skill` in its history read, each at the
// version its pair names and only while the task owner's list holds its record — or while it is the task owner's draft;
// only the loaded skills' scripts become tools, and only those preloaded are sections of the state, one a skill, as
// instructions outside the data envelope. A pair outside the
// list — a colleague's private skill a shared agent names, one its plugin dropped, another user's draft — is left out
// and named in the log, the run goes on.
// Catches: a script tool given before its skill was read, after a refused read, or after the skill left the list;
// a preloaded skill read past the owner's list into the prompt (its text to someone who may not see it); a skipped
// preload that leaves no trace in the log; a step that reads the list's newer version instead of the pinned one, or
// that runs a read skill's scripts at another version than the one the model read.

const OWNER = fixtureId(801);

function skill(
  n: number,
  name: string,
  version = 1,
  owner: { ownerId: string | null; draft: boolean } = {
    ownerId: null,
    draft: false,
  },
): { header: RecordHeader; version: SkillVersion } {
  const versionId = fixtureId(n + 100 * version);
  return {
    header: {
      id: fixtureId(n),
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
      recordId: fixtureId(n),
      name,
      description: `When ${name}`,
      ...owner,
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
  ownerId: fixtureId(900),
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
    /** The descriptions of the scripts the step has as tools: they name the version they come from. */
    scripts: readonly string[];
    /** The skills that are sections of the state. */
    sections: readonly { version: SkillVersion }[];
    /** The preloaded records the log names as skipped; `null` — nothing preloaded, no log line. */
    skipped: readonly string[] | null;
  }>([
    {
      case: 'nothing read yet: no script tool of a skill the model has not read',
      preloaded: [],
      history: [],
      listed: [PRELOADED.header, READ.header],
      scripts: [],
      sections: [],
      skipped: null,
    },
    {
      case: 'a read skill saved anew since: its scripts stay at the version the model read',
      preloaded: [],
      history: [readResult(READ, 'success')],
      listed: [READ_V2.header],
      scripts: ['Runs Read v1'],
      sections: [],
      skipped: null,
    },
    {
      case: 'a refused read offers no script',
      preloaded: [],
      history: [readResult(READ, 'refused')],
      listed: [READ.header],
      scripts: [],
      sections: [],
      skipped: null,
    },
    {
      case: 'a read skill that left the list since loses its scripts',
      preloaded: [],
      history: [readResult(READ, 'success')],
      listed: [],
      scripts: [],
      sections: [],
      skipped: null,
    },
    {
      case: 'a pinned skill whose list row names a newer version: the pinned version loads',
      preloaded: [pin(PRELOADED)],
      history: [],
      listed: [PRELOADED_V2.header],
      scripts: ['Runs Preloaded v1'],
      sections: [PRELOADED],
      skipped: [],
    },
    {
      case: "a preloaded skill outside the owner's list: skipped with a log line, the listed one still loads",
      preloaded: [pin(FOREIGN), pin(PRELOADED)],
      history: [],
      listed: [PRELOADED.header],
      scripts: ['Runs Preloaded v1'],
      sections: [PRELOADED],
      skipped: [FOREIGN.header.id],
    },
    {
      case: 'only an unlisted preloaded skill: no section',
      preloaded: [pin(FOREIGN)],
      history: [],
      listed: [READ.header],
      scripts: [],
      sections: [],
      skipped: [FOREIGN.header.id],
    },
    {
      case: "the task owner's draft loads though no list holds it; another user's draft is skipped",
      preloaded: [pin(OWN_DRAFT), pin(OTHER_DRAFT)],
      history: [],
      listed: [],
      scripts: ['Runs Own draft v1'],
      sections: [OWN_DRAFT],
      skipped: [OTHER_DRAFT.header.id],
    },
  ])(
    '$case',
    async ({ preloaded, history, listed, scripts, sections, skipped }) => {
      const log: LogRecord[] = [];

      const ctx = {
        taskId: fixtureId(800),
        rootId: fixtureId(800),
        ownerId: OWNER,
        stepNo: 1,
        logger: createLogger({
          sinks: [{ write: (record) => log.push(record) }],
          minLevel: 'info',
        }),
      } as unknown as StepContext;

      // The library gives every version by id, as the real one does without a visibility check.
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

      const texts = skillSections(ctx, preloaded, loaded);

      expect(
        loaded.loaded.flatMap(({ content }) =>
          content.scripts.map(({ description }) => description),
        ),
      ).toEqual(scripts);

      expect(
        texts.map(({ key, text }) => ({
          key,
          start: text.split('\n').slice(0, 2),
        })),
      ).toEqual(
        sections.map(({ version }) => ({
          key: `skill:${version.recordId}`,
          start: [`## Skill "${version.name}"`, `${version.name} v1 text`],
        })),
      );

      const preloadLog = log.find(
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
