import { vi } from 'vitest';

import { silentLogger } from '@overture-os/common/testing';
import {
  DeepAgentContentSchema,
  ProcedureDefinitionSchema,
  type DeepAgentContent,
} from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';
import type { StepEffects } from '@overture-os/runtime';

import type {
  AttachableSkill,
  RecordHeader,
} from '../../../start/record-library';
import type { ToolCaller } from '../../../tools/tool';

import { createProposeVersionTool } from './propose-version';

const procedure = ProcedureDefinitionSchema.parse({
  name: 'investigate',
  description: 'Investigate the failure',
  inputs: [],
  operations: [
    {
      id: 'analyze',
      kind: 'task',
      subagent: 'Analyst',
      instruction: 'Find the failure',
      inputs: [],
      outputs: [{ name: 'cause', description: 'Cause', type: 'string' }],
    },
  ],
  completion: {
    outputs: [
      {
        name: 'cause',
        from: { kind: 'operation', operationId: 'analyze', field: 'cause' },
      },
    ],
    evidence: [{ operationId: 'analyze', kind: 'operation_result' }],
  },
});

/** Skill records and the versions a new pair of each pins; `tone` is the base's, pinned at an older version. */
/** What the repository answers for the drafts: a new record with its version 1, or a new version of a record. */
const DRAFT = {
  recordId: fixtureId(80),
  firstVersion: fixtureId(81),
  version: fixtureId(90),
};

const SKILL = {
  tone: { recordId: fixtureId(10), versionId: fixtureId(11) },
  toneBase: { recordId: fixtureId(10), versionId: fixtureId(12) },
  colleagueStyle: { recordId: fixtureId(20), versionId: fixtureId(21) },
  myStyle: { recordId: fixtureId(30), versionId: fixtureId(31) },
  glossary: { recordId: fixtureId(40), versionId: fixtureId(41) },
  notes: { recordId: fixtureId(50), versionId: fixtureId(51) },
};

const base = DeepAgentContentSchema.parse({
  prompt: 'Investigate failures',
  servers: [],
  model: null,
  maxTurns: 20,
  subagents: [
    {
      name: 'Analyst',
      description: 'Analyze failures',
      prompt: 'Find the cause',
      servers: [],
      model: null,
      maxTurns: 20,
      maxRuns: 3,
    },
  ],
  finalSubagent: null,
  procedures: [procedure],
  skills: [SKILL.toneBase],
});

const hypothesis = {
  observation: 'Two past tasks read the same ticket twice',
  change: 'Read each ticket once',
  expectedEffect: 'Fewer tool calls',
  risk: 'A changed ticket is missed',
};

/** The user's attachable skills and his list, as the library and the step give them. */
type SkillWorld = {
  readonly attachable: readonly AttachableSkill[];
  readonly listed: readonly RecordHeader[];
  /** The owner of the base's skill record; absent — the user. */
  readonly toneOwnerId?: string;
};

const noSkills: SkillWorld = { attachable: [], listed: [] };

function proposalTool(world: SkillWorld = noSkills) {
  const createVersion = vi.fn(
    async (input: { agentId: string; content: DeepAgentContent }) => ({
      outcome: 'created',
      id: input.agentId === 'agent' ? 'proposal' : DRAFT.version,
      number: 2,
    }),
  );

  const insertDraft = vi.fn(async (_draft: { name: string }) => ({
    id: DRAFT.recordId,
    versionId: DRAFT.firstVersion,
  }));

  const tool = createProposeVersionTool({
    trainingRows: { find: async () => ({ id: 'training', agentId: 'agent' }) },
    agentRows: {
      findAny: async () => ({ version: 1, content: base, deletedAt: null }),
      visibleVersions: async () => [
        { id: 'active', number: 1, content: base },
        {
          id: 'proposed',
          number: 3,
          content: { ...base, prompt: 'Version 3 prompt' },
        },
      ],
      createVersion,
      insertDraft,
    },
    library: {
      skills: async (ids: readonly string[]) =>
        ids.includes(SKILL.toneBase.versionId)
          ? [
              {
                id: SKILL.toneBase.versionId,
                recordId: SKILL.toneBase.recordId,
                name: 'Tone',
                ownerId: world.toneOwnerId ?? 'owner',
                draft: false,
              },
            ]
          : [],
      attachableSkills: async () => world.attachable,
    },
    logger: silentLogger,
  } as unknown as Parameters<typeof createProposeVersionTool>[0]);

  const propose = (change: Record<string, unknown>) =>
    tool.execute({
      args: tool.argsSchema.parse({ hypothesis, ...change }),
      callId: 'call',
      caller: {
        agentId: 'training',
        ownerId: 'owner',
        listed: world.listed,
      } as unknown as ToolCaller,
      effects: {} as StepEffects,
      prepared: undefined,
    });

  /** The content of the trained agent's version the proposal wrote. */
  const proposal = () =>
    createVersion.mock.calls.find(([input]) => input.agentId === 'agent')?.[0]
      .content;

  return { tool, propose, createVersion, insertDraft, proposal };
}

// omitting procedures keeps the base list; specifying it replaces
// the list. The proposal's complete definition must still resolve references.
describe('procedure proposals', () => {
  it.each([['omitted', { prompt: 'Review errors' }, [procedure]]] as const)(
    'keeps the intended list when %s',
    async (_, change, expected) => {
      const { propose, createVersion } = proposalTool();

      expect(await propose(change)).toMatchObject({
        kind: 'done',
        outcome: 'success',
      });

      expect(createVersion).toHaveBeenCalledOnce();
      const saved = createVersion.mock.calls[0]?.[0].content;
      expect(saved?.procedures).toEqual(expected);
    },
  );

  it('refuses a proposal that leaves an invalid procedure reference', async () => {
    const { propose, createVersion } = proposalTool();

    const result = await propose({
      procedures: [
        {
          ...procedure,
          operations: [{ ...procedure.operations[0], subagent: 'Missing' }],
        },
      ],
    });

    expect(result).toMatchObject({
      kind: 'refused',
      reason: 'invalid_arguments',
    });

    expect(createVersion).not.toHaveBeenCalled();
  });
});

// Catches: a version built on another one than named, or on a version the user does not see.
describe('the version a proposal is built on', () => {
  it.each([
    ['the active one', {}, 'active', 'Investigate failures'],
    ['the one from names', { from: 3 }, 'proposed', 'Version 3 prompt'],
  ] as const)('is %s', async (_, change, baseVersionId, prompt) => {
    const { propose, createVersion } = proposalTool();

    expect(await propose(change)).toMatchObject({ kind: 'done' });

    expect(createVersion.mock.calls[0]?.[0]).toMatchObject({
      content: { prompt },
      baseVersionId,
      hypothesis,
    });
  });

  it('is never one the user does not see', async () => {
    const { propose, createVersion } = proposalTool();

    expect(await propose({ from: 2 })).toMatchObject({
      kind: 'refused',
      text: 'from: there is no version 2.',
    });

    expect(createVersion).not.toHaveBeenCalled();
  });
});

/** A header of the user's list for a skill. */
function header(
  skill: { readonly recordId: string },
  name: string,
  mine: boolean,
): RecordHeader {
  return {
    id: skill.recordId,
    name,
    mine,
    kind: 'skill',
    description: '',
    version: 1,
    versionId: fixtureId(99),
    builtinKey: null,
    author: mine ? null : { id: 'colleague', name: 'Colleague' },
    shared: false,
    offerInChat: true,
  } as RecordHeader;
}

/** An attachable skill at the version a new pair pins. */
function attachable(
  skill: { readonly recordId: string; readonly versionId: string },
  name: string,
): AttachableSkill {
  return { ...skill, name };
}

// The proposal's preloaded skills: a base skill keeps its pinned version, another name is a skill the user may attach
// by the name rule, an unnamed base pair leaves, an unknown or unattachable name or a sixth skill writes nothing.
// Catches: a base pair moving to a newer version, an unnamed pair staying, an unattachable skill being attached.
describe('skill proposals', () => {
  const tone = SKILL.toneBase;

  const world: SkillWorld = {
    attachable: [
      attachable(SKILL.tone, 'Tone'),
      attachable(SKILL.colleagueStyle, 'Style'),
      attachable(SKILL.myStyle, 'style'),
      attachable(SKILL.glossary, 'Glossary'),
    ],
    listed: [
      header(SKILL.tone, 'Tone', true),
      header(SKILL.colleagueStyle, 'Style', false),
      header(SKILL.myStyle, 'style', true),
      header(SKILL.glossary, 'Glossary', false),
      header(SKILL.notes, 'Notes', true),
    ],
  };

  it.each([
    ['skills are omitted', undefined, [tone]],
    [
      'an attachable skill is added after the base one',
      ['tone', 'Glossary'],
      [tone, SKILL.glossary],
    ],
    ['an unnamed base skill leaves', [], []],
  ] as const)('pins the intended pairs when %s', async (_, skills, pins) => {
    const { propose, createVersion } = proposalTool(world);
    expect(await propose({ skills })).toMatchObject({ kind: 'done' });
    expect(createVersion.mock.calls[0]?.[0].content.skills).toEqual(pins);
  });

  it.each([
    [
      "a skill of the user's list he may not attach to this agent",
      ['Notes'],
      'skills: skill Notes is not found or cannot be attached to this agent; skills you may name: Glossary, style, Style, Tone.',
    ],
  ] as const)('refuses %s', async (_, skills, refusal) => {
    const { propose, createVersion } = proposalTool(world);

    expect(await propose({ skills })).toMatchObject({
      kind: 'refused',
      reason: 'invalid_arguments',
      text: refusal,
    });

    expect(createVersion).not.toHaveBeenCalled();
  });
});

/** A draft of a skill named `name`. */
function draft(name: string) {
  return { name, description: `About ${name}`, text: `Follow ${name}` };
}

/** The trained agent in the user's list: his own, or a colleague's he sees. */
function trainedAgent(mine: boolean): RecordHeader {
  return {
    ...header({ recordId: 'agent' }, 'Investigator', mine),
    kind: 'deep_agent',
  };
}

// The proposal's drafts: a draft of a base skill the user may edit or of his own skill is a new version in its
// record's place, any other a new record after the list, only for the user's own agent; a refusal writes nothing.
// Catches: a draft written for a colleague's agent, a colleague's skill changed, the limit of five bypassed.
describe('draft skill proposals', () => {
  const tone = SKILL.toneBase;

  const own: SkillWorld = {
    attachable: [],
    listed: [
      trainedAgent(true),
      header(SKILL.tone, 'Tone', true),
      header(SKILL.myStyle, 'Style', true),
      { ...header({ recordId: fixtureId(35) }, 'Helper', true), kind: 'agent' },
    ],
  };

  const colleagues: SkillWorld = {
    ...own,
    listed: [trainedAgent(false), ...own.listed.slice(1)],
  };

  it.each([
    [
      'a base skill takes its new version in place',
      own,
      [draft('tone')],
      [{ recordId: tone.recordId, versionId: DRAFT.version }],
      undefined,
    ],
    [
      "the user's own skill outside the base is versioned and attached",
      own,
      [draft('Style')],
      [tone, { recordId: SKILL.myStyle.recordId, versionId: DRAFT.version }],
      undefined,
    ],
    [
      'a new skill goes after the list',
      own,
      [draft('Checklist')],
      [tone, { recordId: DRAFT.recordId, versionId: DRAFT.firstVersion }],
      undefined,
    ],
  ] as const)(
    'pins the drafts when %s',
    async (_, world, draftSkills, pins, skills) => {
      const { propose, proposal } = proposalTool(world);

      expect(await propose({ draftSkills, skills })).toMatchObject({
        kind: 'done',
      });

      expect(proposal()?.skills).toEqual(pins);
    },
  );

  it('writes the drafts by the training, a new one as a draft record', async () => {
    const { propose, createVersion, insertDraft } = proposalTool(own);

    await propose({ draftSkills: [draft('Tone'), draft('Checklist')] });

    expect(createVersion).toHaveBeenCalledWith({
      agentId: tone.recordId,
      content: { text: 'Follow Tone', parts: [], scripts: [] },
      trainingId: 'training',
      baseVersionId: null,
      hypothesis: null,
    });

    expect(insertDraft).toHaveBeenCalledWith({
      ownerId: 'owner',
      name: 'Checklist',
      description: 'About Checklist',
      offerInChat: true,
      kind: 'skill',
      content: { text: 'Follow Checklist', parts: [], scripts: [] },
      trainingId: 'training',
    });
  });

  it.each([
    [
      "the user's own skill for a colleague's agent",
      colleagues,
      [draft('Style')],
      /Style cannot be attached/,
    ],
    [
      "a new skill for a colleague's agent",
      colleagues,
      [draft('Checklist')],
      /new skill Checklist can be added only/,
    ],
    [
      "a new skill under a name of the user's record",
      own,
      [draft('helper')],
      /name helper is taken/,
    ],
    [
      "a new version of a colleague's skill",
      {
        ...own,
        toneOwnerId: 'colleague',
        listed: [trainedAgent(true), header(SKILL.tone, 'Tone', false)],
      },
      [draft('Tone')],
      /Tone is not the user's/,
    ],
    [
      'a sixth skill with the drafts',
      own,
      ['A', 'B', 'C', 'D', 'E'].map(draft),
      /at most 5 skills/,
    ],
  ] as const)('refuses %s', async (_, world, draftSkills, refusal) => {
    const { propose, createVersion, insertDraft } = proposalTool(world);

    expect(await propose({ draftSkills })).toMatchObject({
      kind: 'refused',
      text: expect.stringMatching(refusal),
    });

    expect(createVersion).not.toHaveBeenCalled();
    expect(insertDraft).not.toHaveBeenCalled();
  });
});
