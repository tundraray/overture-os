import type { ComputerFacts } from '../../apps/action-check';
import type { LocalAvailability } from '../../apps/local-actions';
import type { Attendance } from '../../tools/tool';
import type { SessionTool } from '../../tools/tool-registry';
import { desktopSection, MODE_HEADINGS, modeSections } from './mode-sections';

const USER: Attendance = { kind: 'user' };

function schedule(access: 'read' | 'full'): Attendance {
  return { kind: 'schedule', scheduleId: 'schedule-1', access };
}

type Modes = Parameters<typeof modeSections>[0];

// Red if a mode is not told, or the end of one could not be told from the first line of its section.
describe('each mode of the turn is a section that starts with its own line', () => {
  it.each<[string, Modes, [string, string][]]>([
    [
      'an ordinary turn',
      { planMode: false, awaitsTrainer: false, attendance: USER },
      [],
    ],
    [
      'a training or a review nobody attends',
      {
        planMode: false,
        awaitsTrainer: false,
        attendance: { kind: 'nobody' },
      },
      [],
    ],
    [
      'plan mode and the trainer together',
      { planMode: true, awaitsTrainer: true, attendance: USER },
      [
        ['mode:plan', MODE_HEADINGS.plan],
        ['mode:trainer', MODE_HEADINGS.trainer],
      ],
    ],
    [
      'a run of a schedule',
      { planMode: false, awaitsTrainer: false, attendance: schedule('read') },
      [['mode:schedule', MODE_HEADINGS.schedule]],
    ],
  ])('%s', (_, modes, expected) => {
    expect(
      modeSections(modes).map(({ key, text }) => [key, text.split('\n')[0]]),
    ).toEqual(expected);
  });
});

// Red if an approval of the steps changes or drops the request for the trainer.
it('the approval of the steps ends plan mode and leaves the trainer section word for word', () => {
  const before = modeSections({
    planMode: true,
    awaitsTrainer: true,
    attendance: USER,
  });
  const after = modeSections({
    planMode: false,
    awaitsTrainer: true,
    attendance: USER,
  });

  expect(after).toEqual(before.filter(({ key }) => key === 'mode:trainer'));
});

// Red if a run is told the access of the other level.
it('a schedule tells what its access level refuses', () => {
  const [read, full] = (['read', 'full'] as const).map(
    (access) =>
      modeSections({
        planMode: false,
        awaitsTrainer: false,
        attendance: schedule(access),
      })[0]?.text,
  );

  expect(read).toContain('The schedule may only read');
  expect(full).toContain('The schedule has full access');
});

// Red if the agent is told a wrong reason, or of a folder where the conversation has no project.
describe("the unavailable actions on the user's computer", () => {
  const ACTIONS = ['find_files', 'list_changes'];
  const tools = ACTIONS.map((name) => ({
    action: {
      declared: { name, title: name, executor: 'local' },
      called: { plugin: { name: 'Project folder' } },
    },
  })) as unknown as SessionTool[];
  const onComputer = (
    findFiles: LocalAvailability,
    listChanges: LocalAvailability,
    projectId: string | null = 'project-1',
  ): ComputerFacts => ({
    address: { kind: 'computer', installationId: 'computer-1' },
    projectId,
    answers: new Map([
      ['find_files', findFiles],
      ['list_changes', listChanges],
    ]),
  });
  const offline = { available: false, reason: 'desktop_offline' } as const;
  const noGit = {
    available: false,
    reason: 'program_missing',
    detail: 'git',
  } as const;

  it.each<[string, ComputerFacts, RegExp[]]>([
    [
      'a message from the web',
      {
        address: { kind: 'none', reason: 'desktop_required' },
        projectId: 'project-1',
        answers: new Map(),
      },
      [/write from the desktop app: find_files, list_changes\.$/],
    ],
    [
      'no connection',
      onComputer(offline, offline),
      [/no connection .*open the desktop app.*: find_files, list_changes\.$/],
    ],
    [
      'one action without its program',
      onComputer({ available: true }, noGit),
      [/\(git\).*: list_changes\.$/],
    ],
    [
      'everything runs',
      onComputer({ available: true }, { available: true }),
      [],
    ],
    ['no project', onComputer(offline, offline, null), []],
  ])('%s', (_, computer, expected) => {
    const texts = desktopSection({ tools, projectOpen: true, computer }).map(
      ({ text }) => text,
    );
    expect(texts).toEqual(
      expected.map((text): unknown => expect.stringMatching(text)),
    );
  });
});
