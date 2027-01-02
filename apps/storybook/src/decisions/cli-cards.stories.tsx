import preview from '#.storybook/preview';
import { http } from 'msw';

import {
  confirmation,
  conversationView,
  fixtureId,
} from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { CliPermissionCard } from '@ui/features/chat/cli/cli-cards';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { WaitingCards } from '../environments';
import { conversationHandlers } from '../handlers';
import { text } from '../testing/play';

import { Stacked, taken } from './stack';

const CHAT = {
  ...conversationView().chat,
  cli: {
    model: null,
    effort: null,
    executor: 'claude_code',
    placeId: fixtureId(9),
    offline: false,
    pluginOff: false,
    here: true,
    firstPending: false,
  },
} as const;

type Ask = {
  decisionId: string;
  subject: 'edit' | 'command' | 'outside' | 'network';
  target: string;
  reason?: string;
  session?: boolean;
  elsewhere?: boolean;
};

const permission = ({
  decisionId,
  subject,
  target,
  reason,
  session = true,
  elsewhere = false,
}: Ask) =>
  confirmation({
    agentId: 'root',
    decisionId,
    kind: 'agents.cli_permission',
    tool: `cli_${subject}`,
    server: null,
    args: {},
    content: { subject, target, reason, session },
    ...(elsewhere && { otherDesktop: true }),
  });

const COMMAND = permission({
  decisionId: 'p1',
  subject: 'command',
  target: 'pnpm --filter @acme/checkout test -- --reporter=verbose',
  reason: 'Run the tests of the checkout after the change.',
});

const PLAN = conversationView({
  chat: CHAT,
  decisions: [
    confirmation({
      agentId: 'root',
      decisionId: 'plan-1',
      kind: 'agents.cli_plan',
      tool: 'cli_plan',
      server: null,
      args: {},
      content: {
        text: '## Retry the payment\n\n1. Add one retry to the gateway client.\n2. Cover it with a test.\n\nThe timeout stays `30 s`.',
      },
    }),
  ],
});

const meta = preview.meta({
  title: 'Blocks/Local CLI/CLI cards',
  component: CliPermissionCard,
  args: { confirmation: COMMAND, byChat: true, onDecide: taken },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  render: ({ confirmation: asked, onDecide }) => (
    <Stacked
      key={asked.decisionId}
      card={CliPermissionCard}
      chat={CHAT}
      confirmation={asked}
      onDecide={onDecide}
    />
  ),
  parameters: {
    docs: {
      description: {
        component: [
          'Codex or Claude Code asks for permission for an action of its own, or waits for a decision about its plan. The head reads "Claude Code asks for permission:", with the task when its sub-agent asks. An edit shows the path and a comparison of the text, a command shows whole in monospace, an access shows the path or the address; "Why" is left out when the program named no purpose.',
          '**Answers.** "Allow once", "Allow until the reply ends" only where the program offers it, and "Decline" without a comment field. A plan is accepted or declined; declined, the program keeps planning. A request that expired closes the card, and the row of the call reads that nobody answered.',
          '**Another computer.** In Web, and on any computer but the one that made the call, the card reads whole and its disclosures work, but the buttons are `aria-disabled`: they take focus, do nothing, and the reason under them is their description.',
        ].join('\n\n'),
      },
    },
  },
});

export const Command = meta.story();

export const Edit = meta.story({
  args: {
    confirmation: confirmation({
      agentId: 'root',
      decisionId: 'p2',
      kind: 'agents.cli_permission',
      tool: 'cli_edit',
      server: null,
      args: {
        files: [
          {
            path: 'src/payments/gateway.ts',
            change: 'edit',
            diffs: [
              {
                oldText: 'return send(order);',
                newText: 'return retry(() => send(order), 1);',
              },
            ],
          },
        ],
      },
      content: {
        subject: 'edit',
        target: 'src/payments/gateway.ts',
        session: true,
      },
    }),
  },
});

export const AccessOutsideTheFolder = meta.story({
  args: {
    confirmation: permission({
      decisionId: 'p3',
      subject: 'outside',
      target: 'D:\\Work\\Shared → E:\\Archive\\Shared',
      session: false,
    }),
  },
});

export const Network = meta.story({
  args: {
    confirmation: permission({
      decisionId: 'p4',
      subject: 'network',
      target: 'registry.npmjs.org',
      reason: 'Install the retry package.',
    }),
  },
});

export const AnotherComputer = meta.story({
  args: {
    confirmation: permission({
      decisionId: 'p5',
      subject: 'command',
      target: 'git push',
      elsewhere: true,
    }),
  },
});

export const Plan = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...conversationHandlers(PLAN));
  },
  render: () => <WaitingCards threadId={PLAN.thread.id} />,
});

export const PlanRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      ...conversationHandlers(PLAN),
      http.post('/api/decisions/:decisionId', () =>
        apiError(409, 'DECISION_CLOSED', 'The request is closed'),
      ),
    );
  },
  render: () => <WaitingCards threadId={PLAN.thread.id} />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('agents.cli.acceptPlan'),
      }),
    );
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
