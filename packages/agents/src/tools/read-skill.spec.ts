import { z } from 'zod';

import { createLogger, type LogRecord } from '@overture-os/common';
import {
  type AgentVersion,
  type ChipRecord,
  type SkillContent,
  type SkillVersion,
} from '@overture-os/contracts';

import { type RecordHeader } from '../start/record-library';

import { createReadSkillTool, ReadSkillArgsSchema } from './read-skill';
import { skillScriptToolName } from './script-tool-name';
import type { ToolCaller, ToolRunResult } from './tool';

// plugins design-skills.md KD-2, KD-3, KD-6, Flow 1, Flow 2 (AC-01.2, AC-02.1, AC-03.1, AC-03.2, AC-06.2; plugins KD-3):
// `read_skill` takes its skill only from the step's list — the task owner's `listVisible` — in every session, so a
// skill the list does not hold is refused even though the library would give its version by id; a part reads by its
// name without case, an unknown part is refused with the skill's parts; a skill with auto-invocation off reads by the
// chip of the message the call answers, a chip naming a skill outside the list opens nothing; a plugin's skill reads
// by `<plugin>:<name>`; the step's preloaded skill wins its name over the name rule and reads at its pinned version.
// Catches: the catalogue bypassed by a name (a colleague's private skill read), a part looked up case-sensitively or
// a wrong part read silently, a chip taken as a right to an unlisted record, a colon refused by the arguments, a
// preloaded skill read at the list's newer version instead of the one the agent's version pins.

const OWNER = '00000000-0000-4000-8000-0000000000b1';
const COLLEAGUE = '00000000-0000-4000-8000-0000000000c1';

function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

interface Skill {
  readonly header: RecordHeader;
  readonly version: SkillVersion;
}

function skill(
  n: number,
  name: string,
  content: Partial<SkillContent> & Pick<SkillContent, 'text'>,
  header: Partial<RecordHeader> = {},
): Skill {
  return {
    header: {
      id: id(n),
      kind: 'skill',
      name,
      description: `When ${name}`,
      version: 1,
      versionId: id(n + 100),
      builtinKey: null,
      author: { id: OWNER, name: 'Boris', disabled: false },
      mine: true,
      shared: false,
      offerInChat: true,
      ...header,
    },
    version: {
      id: id(n + 100),
      recordId: id(n),
      name,
      description: `When ${name}`,
      ownerId: null,
      draft: false,
      number: 1,
      kind: 'skill',
      content: { parts: [], scripts: [], ...content },
    },
  };
}

const OWN = skill(1, 'Reconcile', {
  text: 'OWN main text',
  parts: [{ name: 'Totals', description: 'Read for totals', text: 'OWN part' }],
  scripts: [
    {
      name: 'sum',
      description: 'Adds the totals',
      inputFields: [],
      outputFields: null,
      code: 'return "sum";',
      class: 'read',
    },
  ],
});
/** A colleague's private skill: the library holds its version, the owner's list does not. */
const FOREIGN = skill(
  2,
  'Foreign',
  { text: 'FOREIGN secret' },
  {
    mine: false,
    author: { id: COLLEAGUE, name: 'Anya', disabled: false },
  },
);
/** Auto-invocation off (KD-3): the catalogue leaves it out, the chip still reads it. */
const OFF = skill(3, 'Manual', { text: 'OFF text' }, { offerInChat: false });
/** A plugin's skill, named by the list `<plugin>:<name>` (plugins KD-3). */
const PLUGIN = skill(
  4,
  'sre-tools:Deploy',
  { text: 'PLUGIN text' },
  { mine: false, author: { id: COLLEAGUE, name: 'Anya', disabled: false } },
);
/** A system skill of the own skill's name: the name rule takes the own one, the preload this one. */
const SYSTEM_NAMESAKE = skill(
  5,
  'Reconcile',
  { text: 'SYSTEM text' },
  { mine: false, author: null },
);

/** The version of the system skill the agent's version pins: older than the one its list row names. */
const SYSTEM_PINNED: SkillVersion = {
  ...SYSTEM_NAMESAKE.version,
  id: id(205),
  content: { ...SYSTEM_NAMESAKE.version.content, text: 'SYSTEM pinned text' },
};

const LISTED = [OWN, OFF, PLUGIN, SYSTEM_NAMESAKE].map((entry) => entry.header);
const ALL = [OWN, FOREIGN, OFF, PLUGIN, SYSTEM_NAMESAKE];

function versionOf(preloaded: readonly SkillVersion[]): AgentVersion {
  return {
    id: id(900),
    agentId: id(901),
    number: 1,
    personalOwnerId: null,
    kind: 'agent',
    content: {
      executor: 'model',
      prompt: 'Help.',
      servers: [],
      model: 'anthropic/claude-haiku-5-5',
      maxTurns: 10,
      agents: [],
      tools: [],
      skills: preloaded.map((version) => ({
        recordId: version.recordId,
        versionId: version.id,
      })),
    },
  };
}

function callerOf(
  preloaded: readonly SkillVersion[],
  own: Partial<ToolCaller> = {},
): ToolCaller {
  return {
    agentId: id(800),
    ownerId: OWNER,
    rootId: id(800),
    parentId: null,
    root: true,
    depth: 0,
    run: {
      version: versionOf(preloaded),
      name: 'Helper',
      subagent: null,
      model: 'anthropic/claude-haiku-5-5',
    },
    servers: [],
    trainingId: null,
    fixedTasks: null,
    memory: null,
    payerId: OWNER,
    attendance: { kind: 'user' },
    listed: LISTED,
    preloadedSkills: preloaded,
    loadedSkills: preloaded,
    candidates: [],
    connectable: [],
    ordinaryTools: new Set(),
    ...own,
  };
}

async function read(
  args: { name: string; part?: string },
  options: {
    chip?: ChipRecord;
    preloaded?: readonly SkillVersion[];
    caller?: Partial<ToolCaller>;
  } = {},
): Promise<{ result: ToolRunResult; log: LogRecord[] }> {
  const log: LogRecord[] = [];
  const logger = createLogger({
    sinks: [{ write: (record) => log.push(record) }],
    minLevel: 'info',
  });
  const tool = createReadSkillTool({
    // Every version by id, as the real library reads them without a visibility check (KD-2).
    library: {
      skills: async (versionIds) =>
        ALL.flatMap((entry) =>
          versionIds.includes(entry.version.id) ? [entry.version] : [],
        ),
    },
    history: {
      answeredRecords: async () =>
        options.chip === undefined ? [] : [options.chip],
    },
    codeRun: {
      scriptTool: ({ description }, name) => ({
        name,
        description,
        argsSchema: z.object({}),
        mode: 'outside',
        execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
      }),
    },
    logger,
  });
  const result = await tool.execute({
    args: ReadSkillArgsSchema.parse(args),
    caller: callerOf(options.preloaded ?? [], options.caller),
    callId: 'call-1',
    signal: new AbortController().signal,
    logger,
    guard: (async () => {}) as never,
    toEnd: false,
    deadline: Number.MAX_SAFE_INTEGER,
    yieldSlot: () => {},
  });
  if (result.kind === 'background')
    throw new Error('reading a skill runs no script');
  return { result, log };
}

/** The result as the model reads it: outcome or refusal reason, and the text. */
function shown(result: ToolRunResult): [string, string] {
  return result.kind === 'done'
    ? [result.outcome, result.text]
    : [result.reason, result.text ?? ''];
}

const OWN_READING = [
  'OWN main text',
  "Parts of this skill, read with read_skill by the skill's name and the part:",
  '- Totals — Read for totals',
  'Scripts of this skill, as tools:',
  `- ${skillScriptToolName(OWN.header.id, 'sum')} — Adds the totals`,
].join('\n');

describe('read_skill reads only a skill of the step list', () => {
  it.each<{
    case: string;
    args: { name: string; part?: string };
    chip?: ChipRecord;
    preloaded?: readonly SkillVersion[];
    expected: [string, string];
    /** The skill whose version was read, and how it was found; absent on a refusal. */
    read?: { skillId: string; foundBy: string };
  }>([
    {
      case: 'an own skill by its name without case: its reading with its parts and its scripts as tools',
      args: { name: 'reconcile' },
      expected: ['success', OWN_READING],
      read: { skillId: OWN.header.id, foundBy: 'name' },
    },
    {
      case: "a colleague's private skill the list does not hold is refused, though the library has its version",
      args: { name: 'Foreign' },
      expected: [
        'record_unavailable',
        'There is no skill "Foreign" in your catalogue.',
      ],
    },
    {
      case: 'a part by its name without case: the part text',
      args: { name: 'Reconcile', part: 'totals' },
      expected: ['success', 'OWN part'],
      read: { skillId: OWN.header.id, foundBy: 'name' },
    },
    {
      case: "an unknown part is refused with the skill's parts",
      args: { name: 'Reconcile', part: 'Missing' },
      expected: [
        'invalid_arguments',
        'Skill "Reconcile" has no part "Missing". Its parts: "Totals".',
      ],
    },
    {
      case: 'a skill with auto-invocation off reads by the chip of the message',
      args: { name: 'Manual' },
      chip: { id: OFF.header.id, kind: 'skill', name: 'Manual' },
      expected: ['success', 'OFF text'],
      read: { skillId: OFF.header.id, foundBy: 'chosen' },
    },
    {
      case: 'a chip naming a skill outside the list opens nothing',
      args: { name: 'Foreign' },
      chip: { id: FOREIGN.header.id, kind: 'skill', name: 'Foreign' },
      expected: [
        'record_unavailable',
        'There is no skill "Foreign" in your catalogue.',
      ],
    },
    {
      case: "a plugin's skill by `<plugin>:<name>`",
      args: { name: 'SRE-tools:deploy' },
      expected: ['success', 'PLUGIN text'],
      read: { skillId: PLUGIN.header.id, foundBy: 'name' },
    },
    {
      case: "the step's preloaded skill wins its name over the name rule, at the version the agent pins",
      args: { name: 'Reconcile' },
      preloaded: [SYSTEM_PINNED],
      expected: ['success', 'SYSTEM pinned text'],
      read: { skillId: SYSTEM_NAMESAKE.header.id, foundBy: 'preloaded' },
    },
  ])('$case', async ({ args, chip, preloaded, expected, read: found }) => {
    const { result, log } = await read(args, { chip, preloaded });

    expect(shown(result)).toEqual(expected);
    const reads = log.filter((record) => record.message === 'skill read');
    expect(
      reads.map((record) => ({
        skillId: record.fields.skillId,
        foundBy: record.fields.foundBy,
      })),
    ).toEqual(found === undefined ? [] : [found]);
    // The texts of the skills never reach the log (Security Considerations).
    expect(JSON.stringify(log)).not.toMatch(/OWN|FOREIGN|OFF text|PLUGIN text/);
  });
});

// Red if a script is in the list under another version than the one a call runs, a reading of a part leaves it out, or
// one the request holds from its start is opened again.
describe('read_skill opens the tools of the scripts of the skill', () => {
  const SUM = skillScriptToolName(OWN.header.id, 'sum');
  /** The version of the own skill the history read first: the step runs its scripts. */
  const READ_BEFORE: SkillVersion = {
    ...OWN.version,
    id: id(301),
    content: {
      ...OWN.version.content,
      scripts: OWN.version.content.scripts.map((script) => ({
        ...script,
        description: 'Adds the totals the old way',
      })),
    },
  };

  it.each<[string, string | undefined, Partial<ToolCaller>, string[]]>([
    ['read whole', undefined, {}, [`${SUM}: Adds the totals`]],
    ['read by a part', 'Totals', {}, [`${SUM}: Adds the totals`]],
    [
      'read again after an edit: the version the step runs',
      undefined,
      { loadedSkills: [READ_BEFORE] },
      [`${SUM}: Adds the totals the old way`],
    ],
    [
      'held by the start of the request',
      undefined,
      { ordinaryTools: new Set([SUM]) },
      [],
    ],
  ])('%s', async (_, part, caller, expected) => {
    const { result } = await read(
      { name: 'Reconcile', ...(part === undefined ? {} : { part }) },
      { caller },
    );

    expect(
      (result.kind === 'done' ? (result.tools ?? []) : []).map(
        ({ name, description }) => `${name}: ${description}`,
      ),
    ).toEqual(expected);
  });
});
