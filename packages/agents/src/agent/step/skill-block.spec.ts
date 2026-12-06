import { createLogger, type LogRecord } from '@overture-os/common';
import { READ_SKILL_TOOL, type SkillVersion } from '@overture-os/contracts';
import { type RecordHeader } from '../../start/record-library';
import type { StepContext } from '@overture-os/runtime';

import type { HistoryEntry } from '../../session/history-entries';
import { preloadBlock, skillScriptsOf, stepSkills } from './skill-block';

// plugins design-skills.md KD-2, KD-4, KD-5 (AC-01.2, AC-03.2, AC-04.1, AC-04.3, AC-05.2): a step loads the version's
// preloaded skills and the skills a successful `read_skill` in its history read, each only while the task owner's
// list holds it; only the loaded skills' scripts become tools, and only those preloaded go into the prompt block. A
// preloaded skill outside the list — a colleague's private one a shared agent names, or one its plugin dropped — is
// left out and named in the log, the run goes on.
// Catches: a script tool offered before its skill was read, after a refused read, or after the skill left the list;
// a preloaded skill read past the owner's list into the prompt (its text to someone who may not see it); a skipped
// preload that leaves no trace in the log.

function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

function skill(
  n: number,
  name: string,
): { header: RecordHeader; version: SkillVersion } {
  return {
    header: {
      id: id(n),
      kind: 'skill',
      name,
      description: `When ${name}`,
      version: 1,
      versionId: id(n + 100),
      builtinKey: null,
      author: null,
      mine: true,
      shared: false,
      offerInChat: true,
    },
    version: {
      id: id(n + 100),
      agentId: id(n),
      number: 1,
      kind: 'skill',
      content: {
        text: `${name} text`,
        parts: [],
        scripts: [
          {
            name: 'run',
            description: `Runs ${name}`,
            input: '',
            code: 'return 1;',
            class: 'read',
          },
        ],
      },
    },
  };
}

const PRELOADED = skill(1, 'Preloaded');
const READ = skill(2, 'Read');
/** In the library, never in the owner's list: a colleague's private skill. */
const FOREIGN = skill(3, 'Foreign');
const ALL = [PRELOADED, READ, FOREIGN];

function readResult(
  skillId: string,
  outcome: 'success' | 'refused',
): HistoryEntry {
  return {
    seq: 1,
    kind: 'tool_result',
    createdAt: new Date(0),
    content: {
      callId: `call-${skillId}`,
      tool: READ_SKILL_TOOL,
      server: null,
      args: {},
      outcome,
      refusalReason: outcome === 'refused' ? 'record_unavailable' : null,
      refusalDetail: null,
      text: '',
      startedAt: null,
      finishedAt: null,
      file: null,
      ...(outcome === 'success'
        ? { skill: { skillId, versionId: id(999) } }
        : {}),
    },
  };
}

describe('a step loads only listed skills: preloaded ones into the prompt, read ones as script tools', () => {
  it.each<{
    case: string;
    preloaded: readonly string[];
    history: readonly HistoryEntry[];
    listed: readonly RecordHeader[];
    /** The skills whose scripts are tools. */
    scripts: readonly string[];
    /** The skills of the prompt block, by name; `null` — no block. */
    block: readonly string[] | null;
    /** The preloaded ids the log names as skipped; `null` — nothing preloaded, no log line. */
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
      history: [readResult(READ.header.id, 'success')],
      listed: [READ.header],
      scripts: [READ.header.id],
      block: null,
      skipped: null,
    },
    {
      case: 'a refused read offers no script',
      preloaded: [],
      history: [readResult(READ.header.id, 'refused')],
      listed: [READ.header],
      scripts: [],
      block: null,
      skipped: null,
    },
    {
      case: 'a read skill that left the list since loses its scripts',
      preloaded: [],
      history: [readResult(READ.header.id, 'success')],
      listed: [],
      scripts: [],
      block: null,
      skipped: null,
    },
    {
      case: 'a listed preloaded skill: in the block, its scripts tools',
      preloaded: [PRELOADED.header.id],
      history: [],
      listed: [PRELOADED.header],
      scripts: [PRELOADED.header.id],
      block: ['Preloaded'],
      skipped: [],
    },
    {
      case: "a preloaded skill outside the owner's list: skipped with a log line, the listed one still loads",
      preloaded: [FOREIGN.header.id, PRELOADED.header.id],
      history: [],
      listed: [PRELOADED.header],
      scripts: [PRELOADED.header.id],
      block: ['Preloaded'],
      skipped: [FOREIGN.header.id],
    },
    {
      case: 'only an unlisted preloaded skill: no block at all',
      preloaded: [FOREIGN.header.id],
      history: [],
      listed: [READ.header],
      scripts: [],
      block: null,
      skipped: [FOREIGN.header.id],
    },
  ])(
    '$case',
    async ({ preloaded, history, listed, scripts, block, skipped }) => {
      const log: LogRecord[] = [];
      const ctx = {
        taskId: id(800),
        rootId: id(800),
        ownerId: id(801),
        stepNo: 1,
        logger: createLogger({
          sinks: [{ write: (record) => log.push(record) }],
          secrets: [],
          minLevel: 'info',
        }),
      } as unknown as StepContext;
      // The library gives every version by id, as the real one does without a visibility check (KD-2).
      const library = {
        skills: async (versionIds: readonly string[]) =>
          ALL.flatMap((entry) =>
            versionIds.includes(entry.version.id) ? [entry.version] : [],
          ),
      };

      const loaded = await stepSkills(
        { library } as never,
        preloaded,
        { entries: history, lastSeq: history.length },
        listed,
      );
      const skillScripts = skillScriptsOf(ctx, loaded.loaded);
      const text = preloadBlock(ctx, preloaded, loaded.preloaded);

      expect(skillScripts.map((entry) => entry.skillId)).toEqual(scripts);
      expect(
        text === null
          ? null
          : [...text.matchAll(/## Skill "([^"]+)"/g)].map((match) => match[1]),
      ).toEqual(block);
      expect(text ?? '').not.toContain('Foreign text');
      const preloadLog = log.filter(
        (record) => record.message === 'preloaded skills read',
      );
      expect(
        preloadLog.length === 0 ? null : preloadLog[0]?.fields.skipped,
      ).toEqual(skipped);
    },
  );
});
