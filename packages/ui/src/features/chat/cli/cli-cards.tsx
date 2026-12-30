'use client';

import { useMemo } from 'react';
import { useTranslations } from 'use-intl';
import {
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
  type CliPermission,
  type Confirmation,
  type DecisionRequest,
} from '@overture-os/contracts';
import { cliExecutorOf, cliNameOf } from '@overture-os/client';
import { ApprovalActions, ApprovalCardSummary } from '../../../approval-card';
import {
  ErrorLine,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../card-parts';
import { RowList } from '../../../value-rows';
import { DocumentMarkdown } from '../content/document-markdown';
import { useFeedSelector } from '../feed/feed-context';
import { cliCallOf } from './cli-call';
import { editDiffsOf, EditDiffs } from './cli-edit-diffs';

const ALLOW_ONCE: DecisionRequest = { approve: true };
const ALLOW_UNTIL_REPLY_ENDS: DecisionRequest = {
  approve: true,
  forSession: true,
};
const DECLINE: DecisionRequest = { approve: false };

/** What a CLI wants to be allowed: the action, its target, the comparison of an edit, and why. */
export function CliPermissionCard(props: WaitingCardProps) {
  const { confirmation } = props;
  return confirmation.kind === AGENTS_CLI_PERMISSION_CONFIRMATION ? (
    <PermissionCard {...props} permission={confirmation.content} />
  ) : null;
}

function PermissionCard({
  confirmation,
  onDecide,
  permission,
}: WaitingCardProps & { permission: CliPermission }) {
  const t = useTranslations('agents.cli');
  const tDecision = useTranslations('agents.decision');
  const { pressed, busy, failed, decide } = useDecisionSend<
    'once' | 'reply' | 'decline',
    DecisionRequest
  >(onDecide);
  const { subject, target, reason, session } = permission;
  const action = t(`subject.${subject}`);
  const files = useEditedFiles(confirmation);
  const offered = session !== 'none';
  return (
    <WaitingCard
      label={tDecision('groupAction', { tool: action })}
      confirmation={confirmation}
      state="open"
      narrow={offered ? 'column' : 'row'}
      body={
        <>
          <ApprovalCardSummary
            title={
              <span className="text-foreground min-w-0 text-ui font-medium break-words">
                {action}
              </span>
            }
          >
            <RowList
              density="ui"
              rows={[
                // The comparisons of an edit name its files themselves.
                ...(subject === 'edit' && files.length > 0
                  ? []
                  : [
                      {
                        key: 'target',
                        label: t(`target.${subject}`),
                        value: { kind: 'code' as const, text: target },
                      },
                    ]),
                ...(reason === undefined
                  ? []
                  : [
                      {
                        key: 'reason',
                        label: t('why'),
                        value: { kind: 'text' as const, text: reason },
                      },
                    ]),
              ]}
            />
            <EditDiffs files={files} />
          </ApprovalCardSummary>
          {session === 'all_edits' && (
            <p className="text-muted-foreground text-caption">
              {t('allEdits')}
            </p>
          )}
          {failed && <ErrorLine>{tDecision('sendFailed')}</ErrorLine>}
        </>
      }
      actions={
        <ApprovalActions
          busy={busy}
          elsewhere={confirmation.otherDesktop === true}
          allowOnce={{
            label: t('allowOnce'),
            pressed: pressed === 'once',
            onClick: () => void decide('once', ALLOW_ONCE),
          }}
          alwaysAllow={
            offered
              ? {
                  label: t('allowUntilReplyEnds'),
                  pressed: pressed === 'reply',
                  onClick: () => void decide('reply', ALLOW_UNTIL_REPLY_ENDS),
                }
              : undefined
          }
          deny={{
            label: t('decline'),
            pressed: pressed === 'decline',
            onClick: () => void decide('decline', DECLINE),
          }}
        />
      }
    />
  );
}

/** The comparisons of the edit a permission is asked for; none for any other action. */
function useEditedFiles({ tool, args }: Confirmation) {
  return useMemo(() => {
    const call = cliCallOf({ toolName: tool, args });
    return call?.name === 'cli_edit' ? editDiffsOf(call.args.files) : [];
  }, [tool, args]);
}

/** The plan of a CLI, whole: accepted, it starts the work; declined, the CLI keeps planning. */
export function CliPlanCard({ confirmation, onDecide }: WaitingCardProps) {
  const t = useTranslations('agents.cli');
  const tDecision = useTranslations('agents.decision');
  const executor = useFeedSelector(
    ({ view }) => cliExecutorOf(view, confirmation.agentId),
    null,
  );
  const { pressed, busy, failed, decide } = useDecisionSend<
    'accept' | 'decline',
    DecisionRequest
  >(onDecide);
  if (confirmation.kind !== AGENTS_CLI_PLAN_CONFIRMATION) return null;
  const cli = cliNameOf(executor);
  const title = t('planTitle', { cli });
  return (
    <WaitingCard
      label={title}
      confirmation={confirmation}
      state="open"
      narrow="row"
      body={
        <>
          <h3 className="text-heading font-semibold break-words">{title}</h3>
          <DocumentMarkdown text={confirmation.content.text} />
          <p className="text-muted-foreground text-caption">
            {t('planHint', { cli })}
          </p>
          {failed && <ErrorLine>{tDecision('sendFailed')}</ErrorLine>}
        </>
      }
      actions={
        <ApprovalActions
          busy={busy}
          elsewhere={confirmation.otherDesktop === true}
          allowOnce={{
            label: t('acceptPlan'),
            pressed: pressed === 'accept',
            onClick: () => void decide('accept', ALLOW_ONCE),
          }}
          deny={{
            label: t('decline'),
            pressed: pressed === 'decline',
            onClick: () => void decide('decline', DECLINE),
          }}
        />
      }
    />
  );
}
