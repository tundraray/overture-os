import { DeepAgentContentSchema } from '@overture-os/contracts';
import type { AgentVersionRow } from '@overture-os/db';

import type { RecordHeader } from '../../../start/record-library';

import { versionSkills } from './version-skills';

const SKILL = { text: 'Follow it', parts: [], scripts: [] };
const VERSION_ID = '00000000-0000-4000-8000-000000000001';
const RECORD_ID = '00000000-0000-4000-8000-000000000002';

/** A skill version row: written by a user or a training, of a record a training created or not. */
function row(
  fields: Partial<AgentVersionRow> & Pick<AgentVersionRow, 'number'>,
): AgentVersionRow {
  return {
    id: VERSION_ID,
    agentId: RECORD_ID,
    kind: 'skill',
    name: 'Tone',
    description: '',
    content: SKILL,
    ownerId: 'owner',
    pluginId: null,
    activeVersionId: 'active',
    baseVersionId: null,
    hypothesis: null,
    trainingId: null,
    recordTrainingId: null,
    ...fields,
  };
}

const LISTED = [{ id: RECORD_ID, kind: 'skill' } as RecordHeader];

// The skills a training's view shows its starter: only those he reads, a skill the training created stays new after
// its activation. Catches: a colleague's hidden skill named on the result screen, a created skill shown as a version.
describe('versionSkills', () => {
  it.each([
    [
      "a colleague's skill the starter does not see is left out",
      row({ number: 1, ownerId: 'colleague' }),
      [],
      [],
    ],
    [
      "the starter's unlisted draft the training created is new",
      row({
        number: 1,
        activeVersionId: null,
        trainingId: 'training',
        recordTrainingId: 'training',
      }),
      [],
      [{ name: 'Tone', version: 1, draft: 'new' }],
    ],
    [
      "the training's version of an existing skill is a version",
      row({ number: 3, trainingId: 'training' }),
      LISTED,
      [{ name: 'Tone', version: 3, draft: 'version' }],
    ],
  ] as const)('%s', (_, skillRow, headers, expected) => {
    const content = DeepAgentContentSchema.parse({
      prompt: 'Investigate',
      servers: [],
      model: null,
      maxTurns: 20,
      subagents: [
        {
          name: 'Analyst',
          description: 'Analyze',
          prompt: 'Find the cause',
          servers: [],
          model: null,
          maxTurns: 20,
          maxRuns: 3,
        },
      ],
      finalSubagent: null,
      procedures: [],
      skills: [{ recordId: skillRow.agentId, versionId: skillRow.id }],
    });

    expect(
      versionSkills(content, [skillRow], {
        trainingId: 'training',
        ownerId: 'owner',
        headers,
      }),
    ).toMatchObject(expected);
  });
});
