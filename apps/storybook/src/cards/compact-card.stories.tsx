import preview from '#.storybook/preview';
import { ClipboardList, FileSpreadsheet, ListTodo } from 'lucide-react';
import { fn } from 'storybook/test';

import { fileSummary, fixtureId } from '@overture-os/contracts/testing';

import { CompactCard } from '@ui/features/chat/cards/compact-card';
import { ShellServicesProvider } from '@ui/testing/shell-services';

const FILE = { ...fileSummary(fixtureId(1), 'incidents.csv'), size: 8_808_038 };
const ARCHIVE = fileSummary(fixtureId(2), 'gateway-logs.zip');

const meta = preview.meta({
  title: 'Blocks/Chat cards/Compact card',
  component: CompactCard,
  args: {
    Icon: ClipboardList,
    name: 'Sort the weekend alerts',
    line: 'Changed · In progress',
    onOpen: fn(),
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'The card on the place of a result of the agent’s work: the plan of the conversation, a file, a test run or a training, a task, an app. It says what the result is and one line about it, so the feed still reads as a conversation. “Open” shows the whole result in a tab of the side panel, and everything done with the result is done there.',
          '',
          '**When not.** A notepad document is an artifact card, an agent’s report is a report handoff, and a picture an agent saved stands in the feed as the picture itself.',
          '',
          '**Where.** In the text of a turn below its chain, on the place of the call that made the result, and always visible. No cards stand between the final answers of two turns.',
          '',
          '**By kind.**',
          '- Test run, training: the name of the run; while it works “Now: {task}”, then the result of the last round. Every such card of a conversation opens the same tab.',
          '- File: the name, cut in the middle so the extension stays; size and extension. A text opens in a tab, a PDF in a new browser tab, any other file only downloads. No preview of the content.',
          '- Plan: “Plan”, how many tasks are done and the one in progress, then the task rows. Every plan card opens the same tab.',
          '- App: the app’s name (“App” until the chat gives one) and the build stage. One card per app in a turn: retries change its line, they add no card.',
          '- Task: the title, what the agent did and the task’s status; the title, status and time are the current ones. A task with a time has a time row, which wraps on a narrow screen so the zone stays in sight.',
          '',
          '**Text.** The name and the line carry no markup, links or line breaks. A deleted item says so in the line.',
          '',
          '**Keyboard and focus.** The card itself is not pressable, only its buttons are. “Download” comes before “Open” in the Tab order and keeps the focus. “Open” moves focus to the chosen tab of the panel; for a PDF, which opens in a new browser tab, focus stays on the button.',
          '',
          '**Announced.** The card is a `group` named by the item, described by its line. “Open” is “Open «{name}» in the panel” with `aria-controls` while the panel is open (“Open «{name}» in a new tab” for a PDF, without it); “Download” is “Download «{name}»”. A change of the line is not announced. The state is told by an icon and words, never by colour alone.',
        ].join('\n'),
      },
    },
  },
});

export const Default = meta.story({});

export const Working = meta.story({
  args: { line: 'Now: Compare with the last release', state: 'working' },
});

export const Gone = meta.story({
  args: { line: 'Task deleted', state: 'gone' },
});

export const Loading = meta.story({
  args: { Icon: ListTodo, name: 'Plan', line: null, state: 'loading' },
});

export const Failed = meta.story({
  args: {
    Icon: ListTodo,
    name: 'Plan',
    line: 'Couldn’t load the task list',
    state: 'failed',
  },
});

/** A card with nothing to open, as in the own conversation of a test run. */
export const NoOpen = meta.story({ args: { onOpen: null } });

export const FileThatOpens = meta.story({
  args: {
    Icon: FileSpreadsheet,
    name: FILE.name,
    line: '8.4 MB · CSV',
    download: FILE,
    opensInPanel: true,
  },
});

export const FileToDownload = meta.story({
  args: {
    Icon: FileSpreadsheet,
    name: ARCHIVE.name,
    line: '10 B · ZIP',
    download: ARCHIVE,
    onOpen: undefined,
  },
});

export const LongText = meta.story({
  args: {
    name: 'Sort the alerts of the weekend, group them by service and name the three loudest ones',
    line: 'Changed · In progress · the last run stopped on a request the gateway refused, the agent will try again',
  },
});

export const WrappedLine = meta.story({
  args: {
    line: 'Changed, access is now read only: the instruction was edited, so give full access again if the task needs it',
    wrapLine: true,
  },
});

export const Narrow = meta.story({
  args: LongText.input.args,
  globals: { viewport: { value: 'mobile2' } },
});
