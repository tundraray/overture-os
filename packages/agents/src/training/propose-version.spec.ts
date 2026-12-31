import { vi } from 'vitest';

import { createLogger } from '@overture-os/common';
import {
  DeepAgentContentSchema,
  ProcedureDefinitionSchema,
  type Attempt,
  type AttemptOutcome,
  type DeepAgentContent,
} from '@overture-os/contracts';
import type { StepEffects } from '@overture-os/runtime';

import type { AttachableSkill, RecordHeader } from '../start/record-library';
import type { ToolCaller } from '../tools/tool';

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

/** A UUID numbered `n`. */
function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

const UUIDS = { first: uuid(1), second: uuid(2) };

/** Skill records and the versions a new pair of each pins; `tone` is the base's, pinned at an older version. */
/** What the repository answers for the drafts: a new record with its version 1, or a new version of a record. */
const DRAFT = { recordId: uuid(80), firstVersion: uuid(81), version: uuid(90) };

const SKILL = {
  tone: { recordId: uuid(10), versionId: uuid(11) },
  toneBase: { recordId: uuid(10), versionId: uuid(12) },
  colleagueStyle: { recordId: uuid(20), versionId: uuid(21) },
  myStyle: { recordId: uuid(30), versionId: uuid(31) },
  glossary: { recordId: uuid(40), versionId: uuid(41) },
  notes: { recordId: uuid(50), versionId: uuid(51) },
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

/** An attempt of round `round`; an assessed one has an outcome. */
function attempt(
  round: number,
  number: number,
  versionId: string | null,
  assessed: boolean,
): Attempt {
  const common = {
    round,
    number,
    startSpentUsd: 0,
    pairs: [],
    activatedAt: null,
  };

  if (versionId === null) return { ...common, versionId, outcome: null };

  return assessed
    ? { ...common, versionId, outcome: {} as AttemptOutcome }
    : { ...common, versionId, outcome: null };
}

const firstAssessed = attempt(2, 1, UUIDS.first, true);
const openSecond = attempt(2, 2, null, false);

/** The user's attachable skills and his list, as the library and the step give them. */
type SkillWorld = {
  readonly attachable: readonly AttachableSkill[];
  readonly listed: readonly RecordHeader[];
  /** The owner of the base's skill record; absent — the user. */
  readonly toneOwnerId?: string;
};

const noSkills: SkillWorld = { attachable: [], listed: [] };

function proposalTool(
  attempts: readonly Attempt[] = [openSecond],
  world: SkillWorld = noSkills,
) {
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

  const update = vi.fn(
    async (_id: string, _patch: { attempts: Attempt[] }) => undefined,
  );

  const findVersion = vi.fn(async (id: string) => ({
    kind: 'deep_agent',
    number: id === 'base' ? 1 : 3,
    content: id === 'base' ? base : { ...base, prompt: 'Attempt 1 prompt' },
  }));

  const tool = createProposeVersionTool({
    trainingRows: {
      find: async () => ({
        id: 'training',
        agentId: 'agent',
        baseVersionId: 'base',
        description: null,
        round: 2,
        attempts,
      }),
      update,
    },
    agentRows: { findVersion, createVersion, insertDraft },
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
    logger: createLogger({ sinks: [], minLevel: 'error' }),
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

  return { tool, propose, createVersion, insertDraft, update, proposal };
}

// omitting procedures keeps the base list; specifying it replaces
// the list. The proposal's complete definition must still resolve references.
describe('procedure proposals', () => {
  const revised = { ...procedure, description: 'Investigate payment failures' };

  it.each([
    ['omitted', { prompt: 'Review errors' }, [procedure]],
    ['replaced', { procedures: [revised] }, [revised]],
    ['removed', { procedures: [] }, []],
  ] as const)(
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
    const { propose, createVersion, update } = proposalTool();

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
    expect(update).not.toHaveBeenCalled();
  });
});

// A training's version belongs to its round's open attempt: once per attempt, built on the base or on an assessed
// attempt of the same round, always with a full hypothesis.
describe('attempt proposals', () => {
  it.each([
    ['no attempt is open', [firstAssessed], {}, /no open attempt/],
    [
      'the open attempt has its version',
      [attempt(2, 1, UUIDS.second, false)],
      {},
      /has its version already/,
    ],
    [
      'from names an attempt not assessed',
      [firstAssessed, openSecond],
      { from: 2 },
      /not an assessed attempt/,
    ],
    [
      'from names an attempt of an earlier round',
      [attempt(1, 1, UUIDS.first, true), openSecond],
      { from: 1 },
      /not an assessed attempt/,
    ],
  ] as const)('refuses when %s', async (_, attempts, change, refusal) => {
    const { propose, createVersion, update } = proposalTool(attempts);

    expect(await propose(change)).toMatchObject({
      kind: 'refused',
      text: expect.stringMatching(refusal),
    });

    expect(createVersion).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['the base', {}, 'Investigate failures'],
    ['the attempt from names', { from: 1 }, 'Attempt 1 prompt'],
  ] as const)(
    'builds the open attempt on %s and writes its version',
    async (_, change, prompt) => {
      const { propose, createVersion, update } = proposalTool([
        firstAssessed,
        openSecond,
      ]);

      expect(await propose(change)).toMatchObject({ kind: 'done' });

      expect(createVersion.mock.calls[0]?.[0]).toMatchObject({
        content: { prompt },
        hypothesis,
      });

      expect(update).toHaveBeenCalledWith('training', {
        attempts: [firstAssessed, { ...openSecond, versionId: 'proposal' }],
      });
    },
  );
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
    versionId: uuid(99),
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
    ['a base skill is named in another case', ['TONE'], [tone]],
    [
      'an attachable skill is added after the base one',
      ['tone', 'Glossary'],
      [tone, SKILL.glossary],
    ],
    [
      "the user's own skill wins a colleague's of one name",
      ['Style'],
      [SKILL.myStyle],
    ],
    ['an unnamed base skill leaves', [], []],
  ] as const)('pins the intended pairs when %s', async (_, skills, pins) => {
    const { propose, createVersion } = proposalTool([openSecond], world);
    expect(await propose({ skills })).toMatchObject({ kind: 'done' });
    expect(createVersion.mock.calls[0]?.[0].content.skills).toEqual(pins);
  });

  it.each([
    [
      'an unknown name',
      ['Missing'],
      'skills: skill Missing is not found or cannot be attached to this agent; skills you may name: Glossary, style, Style, Tone.',
    ],
    [
      "a skill of the user's list he may not attach to this agent",
      ['Notes'],
      'skills: skill Notes is not found or cannot be attached to this agent; skills you may name: Glossary, style, Style, Tone.',
    ],
  ] as const)('refuses %s', async (_, skills, refusal) => {
    const { propose, createVersion, update } = proposalTool(
      [openSecond],
      world,
    );

    expect(await propose({ skills })).toMatchObject({
      kind: 'refused',
      reason: 'invalid_arguments',
      text: refusal,
    });

    expect(createVersion).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a sixth skill', async () => {
    const names = ['A', 'B', 'C', 'D', 'E', 'F'];

    const { propose, createVersion } = proposalTool([openSecond], {
      attachable: names.map((name, index) =>
        attachable(
          { recordId: uuid(60 + index), versionId: uuid(70 + index) },
          name,
        ),
      ),
      listed: [],
    });

    expect(await propose({ skills: names })).toMatchObject({
      kind: 'refused',
      reason: 'invalid_arguments',
      text: expect.stringMatching(/skills/),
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
      { ...header({ recordId: uuid(35) }, 'Helper', true), kind: 'agent' },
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
    [
      'a new skill is also named in the skills',
      own,
      [draft('Checklist')],
      [tone, { recordId: DRAFT.recordId, versionId: DRAFT.firstVersion }],
      ['Tone', 'checklist'],
    ],
    [
      "the base skill of a colleague's agent is versioned when it is the user's",
      colleagues,
      [draft('Tone')],
      [{ recordId: tone.recordId, versionId: DRAFT.version }],
      undefined,
    ],
  ] as const)(
    'pins the drafts when %s',
    async (_, world, draftSkills, pins, skills) => {
      const { propose, proposal } = proposalTool([openSecond], world);

      expect(await propose({ draftSkills, skills })).toMatchObject({
        kind: 'done',
      });

      expect(proposal()?.skills).toEqual(pins);
    },
  );

  it('writes the drafts by the training, a new one as a draft record', async () => {
    const { propose, createVersion, insertDraft } = proposalTool(
      [openSecond],
      own,
    );

    await propose({ draftSkills: [draft('Tone'), draft('Checklist')] });

    expect(createVersion).toHaveBeenCalledWith({
      agentId: tone.recordId,
      content: { text: 'Follow Tone', parts: [], scripts: [] },
      trainingId: 'training',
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
    const { propose, createVersion, insertDraft, update } = proposalTool(
      [openSecond],
      world,
    );

    expect(await propose({ draftSkills })).toMatchObject({
      kind: 'refused',
      text: expect.stringMatching(refusal),
    });

    expect(createVersion).not.toHaveBeenCalled();
    expect(insertDraft).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

// Catches: a version, and its paid tests, made beside a training of the same agent when the test run's own row comes
// first, or a refusal that does not say which training runs; a test run that writes a skill into the user's library.
describe('test run proposals', () => {
  const testRun = {
    id: 'test-run',
    agentId: 'agent',
    baseVersionId: 'base',
    description: 'Sorts orders out',
    tests: [{ rounds: [{ verdict: 'passed' }] }],
  };

  const training = {
    id: 'training',
    agentId: 'agent',
    description: null,
    roundStartedAt: new Date('2026-03-04T05:06:07.000Z'),
  };

  it.each([
    [
      'a change while a training of the agent runs, naming its start',
      [testRun, training],
      { prompt: 'Review errors' },
      /training of this agent is running, started at 2026-03-04T05:06:07\.000Z/,
    ],
    [
      'a draft skill',
      [testRun],
      { draftSkills: [draft('Checklist')] },
      /draftSkills: a test run cannot write skills/,
    ],
  ] as const)('refuses %s', async (_, unfinished, change, refusal) => {
    const createVersion = vi.fn(async () => ({
      outcome: 'created',
      id: 'proposal',
      number: 2,
    }));

    const insertDraft = vi.fn(async () => ({
      id: DRAFT.recordId,
      versionId: DRAFT.firstVersion,
    }));

    const tool = createProposeVersionTool({
      trainingRows: {
        find: async () => testRun,
        unfinishedOf: async () => unfinished,
      },
      agentRows: {
        findVersion: async () => ({
          kind: 'deep_agent',
          number: 1,
          content: base,
        }),
        trainingVersions: async () => [],
        findAny: async () => ({ deletedAt: null }),
        createVersion,
        insertDraft,
      },
      sessionTaskRows: {
        list: async () => [{ number: 4, status: 'completed' }],
      },
      library: { skills: async () => [], attachableSkills: async () => [] },
      logger: createLogger({ sinks: [], minLevel: 'error' }),
    } as unknown as Parameters<typeof createProposeVersionTool>[0]);

    expect(
      await tool.execute({
        args: tool.argsSchema.parse({ hypothesis, ...change }),
        callId: 'call',
        caller: {
          agentId: 'test-run',
          ownerId: 'owner',
          listed: [trainedAgent(true)],
        } as unknown as ToolCaller,
        effects: {} as StepEffects,
        prepared: undefined,
      }),
    ).toMatchObject({
      kind: 'refused',
      text: expect.stringMatching(refusal),
    });

    expect(createVersion).not.toHaveBeenCalled();
    expect(insertDraft).not.toHaveBeenCalled();
  });
});
