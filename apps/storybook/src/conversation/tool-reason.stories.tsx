import preview from '#.storybook/preview';
import { useTranslations } from 'use-intl';

import { CONNECT_SERVER_TOOL } from '@overture-os/contracts';

import { reasonLine, ReasonParagraph } from '@ui/elements/tool-reason';

const meta = preview.meta({
  title: 'Blocks/Agent steps/Tool reason',
  parameters: {
    docs: {
      description: {
        component: [
          'The line under a tool call that says why it did not go through.',
          '',
          '- The text comes from the platform reason codes, never from the raw error of a server or a model.',
          '- "Outcome unknown" is said only when the call itself reported it: the change may have gone through.',
          '- A rejected token or a missing sign-in links to the account page.',
        ].join('\n'),
      },
    },
  },
});

type Call = Parameters<typeof reasonLine>[3];

const CALL: Call = {
  outcome: 'refused',
  artifact: null,
  server: 'backoffice',
  plugin: null,
  toolName: 'create_ticket',
  result: '',
  tokenServer: false,
  renderAccountLink: (children) => (
    <a href="/account" className="underline">
      {children}
    </a>
  ),
};

function Reason(call: Partial<Call>) {
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const line = reasonLine(t, tChat, tAgents, { ...CALL, ...call });

  return line === null ? null : <ReasonParagraph {...line} />;
}

export const Refused = meta.story({ render: () => <Reason /> });

export const NotSaved = meta.story({
  render: () => (
    <Reason toolName="edit_record" result="The name is already taken." />
  ),
});

export const UnknownOutcome = meta.story({
  render: () => <Reason outcome="unknown" artifact={{ outcome: 'unknown' }} />,
});

export const ConnectUnattended = meta.story({
  render: () => (
    <Reason
      toolName={CONNECT_SERVER_TOOL}
      artifact={{ refusalReason: 'unattended' }}
    />
  ),
});

export const Stopped = meta.story({
  render: () => (
    <Reason outcome="interrupted" artifact={{ interruption: 'stopped' }} />
  ),
});

export const SignInNeeded = meta.story({
  render: () => <Reason outcome="auth_required" />,
});

export const TokenRejected = meta.story({
  render: () => <Reason outcome="auth_required" tokenServer />,
});
