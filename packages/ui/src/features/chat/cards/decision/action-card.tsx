'use client';

import { useMessages, useTranslations } from 'use-intl';

import {
  AGENTS_TOOL_CONFIRMATION,
  type DecisionRequest,
} from '@overture-os/contracts';

import {
  ApprovalActions,
  ApprovalCardSummary,
} from '../../../../approval-card';
import {
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../../card-parts';
import {
  CanCallList,
  runCodeContentOf,
  taskRowsOf,
} from '../../../../decision-call';
import { runCodeView } from '../../../../run-code';
import { valueRows } from '../../../../value-row-format';
import { ValueRows } from '../../../../value-rows';
import { OriginLabel } from '../origin-label';

import { APPROVE, REJECT, SendFailed, useCallLabels } from './decision-parts';

const ALLOW_IN_CONVERSATION: DecisionRequest = {
  approve: true,
  allowInConversation: true,
};

/** A changing action of an agent or the chat: the tool as the title, its technical name, its arguments. */
export function ActionCard({
  confirmation,
  byChat,
  onDecide,
}: WaitingCardProps) {
  const { kind, tool, server, args } = confirmation;
  const t = useTranslations('agents');
  const tChat = useTranslations('chat');
  const { tools } = useMessages();
  const { title, args: argLabels } = useCallLabels(confirmation);
  const { pressed, busy, failed, decide } = useDecisionSend<
    'approve' | 'allow' | 'reject',
    DecisionRequest
  >(onDecide);
  // The server takes the third answer only for an MCP tool: a code run and an agent's script come without a server.
  const allowsInConversation =
    kind === AGENTS_TOOL_CONFIRMATION && server !== null;
  const toolTitle = server === null ? undefined : confirmation.toolTitle;
  const runContent = runCodeContentOf(confirmation);
  const runCode = runCodeView(
    { tool, server, args, scriptCode: runContent?.script?.code },
    tools,
  );
  const taskRows = taskRowsOf(
    confirmation,
    argLabels ?? {},
    t('taskCard.subtasks'),
  );
  return (
    <WaitingCard
      label={t('decision.groupAction', { tool: title })}
      confirmation={confirmation}
      state="open"
      // The three answers stand in a full-width column below 480 px.
      narrow={allowsInConversation ? 'column' : 'row'}
      body={
        <>
          <OriginLabel confirmation={confirmation} byChat={byChat} />
          <ApprovalCardSummary
            title={
              <>
                <span className="text-foreground min-w-0 text-ui font-medium break-words">
                  {title}
                </span>
                {toolTitle === undefined && server !== null && (
                  <span className="text-muted-foreground shrink-0 text-caption font-medium">
                    · {server}
                  </span>
                )}
              </>
            }
            // A built-in tool's title stands alone, without the technical line; a saved script reads by its
            // description.
            subtitle={
              toolTitle !== undefined && server !== null
                ? `${tool} · ${server}`
                : runContent?.script?.description
            }
          >
            <ValueRows
              label={tChat('tool.arguments')}
              rows={runCode?.rows ?? taskRows ?? valueRows(args, argLabels)}
              script={runCode?.script}
              raw={
                typeof args === 'string' ? args : JSON.stringify(args, null, 2)
              }
              disclosure
              density="ui"
            />
            {runContent !== null && <CanCallList items={runContent.canCall} />}
          </ApprovalCardSummary>
          {failed && <SendFailed />}
        </>
      }
      actions={
        <ApprovalActions
          busy={busy}
          allowOnce={{
            label: t('decision.approve'),
            pressed: pressed === 'approve',
            onClick: () => void decide('approve', APPROVE),
          }}
          alwaysAllow={
            allowsInConversation
              ? {
                  label: t('decision.allowInConversation'),
                  pressed: pressed === 'allow',
                  onClick: () => void decide('allow', ALLOW_IN_CONVERSATION),
                }
              : undefined
          }
          deny={{
            label: t('decision.reject'),
            pressed: pressed === 'reject',
            onClick: () => void decide('reject', REJECT),
          }}
        />
      }
    />
  );
}
