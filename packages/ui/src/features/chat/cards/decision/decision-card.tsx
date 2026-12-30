'use client';

import {
  ApprovalActions,
  ApprovalButton,
  ApprovalCardSummary,
} from '../../../../approval-card';
import {
  ErrorLine,
  useCardEdit,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '../../../../card-parts';
import { ValueRows } from '../../../../value-rows';
import { Textarea } from '../../../../textarea';
import { StateBadge } from '../../../../state-badge';
import { toolCallLabels } from '../../../../tool-labels';
import { pluginName } from '../../../../plugin-action';
import { commandOf, fileEditOf } from '../../../../project-folder-call';
import { runCodeView } from '../../../../run-code';
import { valueRows } from '../../../../value-row-format';
import { OriginLabel } from '../origin-label';
import { BriefRecordLabel, SelfLearningNote } from './decision-brief';
import { FileEditDetails, ProgramDetails } from './folder-action-details';
import { RecordDecisionBody } from './record-decision-body';
import { useId, useState, type ReactNode } from 'react';
import { useMessages, useTranslations } from 'use-intl';
import {
  AGENTS_TOOL_CONFIRMATION,
  type Confirmation,
  type DecisionRequest,
} from '@overture-os/contracts';
import {
  BRIEF_PARTS,
  briefOf,
  pickText,
  type BriefField,
  type BriefText,
} from '../../../../decision-brief';
import {
  CanCallList,
  StepsBody,
  runCodeContentOf,
  stepsOf,
  taskRowsOf,
} from '../../../../decision-call';
import { recordCardOf } from '@overture-os/client';

/**
 * The third answer stands only on the action card of an MCP tool or of a plugin's action — the server takes it on no
 * other: a code run and an agent's script come without either, a brief and a record card are other kinds.
 */
const allowsInConversation = (confirmation: Confirmation): boolean =>
  confirmation.kind === AGENTS_TOOL_CONFIRMATION &&
  (confirmation.server !== null || confirmation.action !== undefined);

type Pressed = 'approve' | 'allow' | 'reject' | 'launch' | 'launchEdited';

const APPROVE: DecisionRequest = { approve: true };
const REJECT: DecisionRequest = { approve: false };
const ALLOW_IN_CONVERSATION: DecisionRequest = {
  approve: true,
  allowInConversation: true,
};

/**
 * The one decision window of KD-5 in the waiting stack (decision-card.md, UXRD CV-03, MC-19, MC-20, MC-21): a mutating
 * action of an agent or the chat, a deep agent's brief, a record card, or the chat's proposed steps (turn-context TC-03). Sending lasts until the re-read, which takes
 * the answered card out of the stack, also when it was answered in another copy.
 */
export function DecisionCard({
  confirmation,
  byChat,
  onDecide,
}: WaitingCardProps) {
  const brief = briefOf(confirmation);
  const record = brief === null ? recordCardOf(confirmation) : null;
  const steps = stepsOf(confirmation);
  const tAgents = useTranslations('agents');
  const tChat = useTranslations('chat');
  const { tools, common } = useMessages();
  const { tool, server, args, action } = confirmation;
  const toolTitle = server === null ? undefined : confirmation.toolTitle;
  const { title: toolName, args: argLabels } = toolCallLabels(tools, {
    tool,
    server,
    toolTitle,
    actionTitle: action?.title,
    argLabels: confirmation.argLabels,
  });
  const thirdAnswer =
    brief === null &&
    record === null &&
    steps === null &&
    allowsInConversation(confirmation);
  const { pressed, busy, failed, decide, clearFailure } = useDecisionSend<
    Pressed,
    DecisionRequest
  >(onDecide);
  const [emptyQuestion, setEmptyQuestion] = useState(false);
  const { draft, setDraft, fieldRef, editButtonRef, start, cancel, onKeyDown } =
    useCardEdit<BriefText>({
      busy,
      onCancel: () => {
        clearFailure();
        setEmptyQuestion(false);
      },
    });
  const editing = draft !== null;
  const fieldId = useId();
  /** The call runs on another computer of the user, so only its app answers. */
  const elsewhere = confirmation.otherDesktop === true;
  const elsewhereId = useId();

  const launchDecision = (text: BriefText): DecisionRequest =>
    brief === null
      ? APPROVE
      : {
          approve: true,
          args: {
            deepAgent: brief.deepAgent,
            ...(brief.files !== undefined && { files: brief.files }),
            ...pickText(text),
          },
        };

  const startEdit = (): void => {
    if (brief === null) return;
    clearFailure();
    start(brief.text);
  };
  const changeField = (field: BriefField, value: string): void => {
    setDraft((current) =>
      current === null ? null : { ...current, [field]: value },
    );
    if (field === 'question') setEmptyQuestion(false);
  };
  const launchEdited = (): void => {
    if (busy || draft === null) return;
    // The empty-question state: the request must not go out.
    const empty = draft.question.trim() === '';
    setEmptyQuestion(empty);
    if (empty) return;
    void decide('launchEdited', launchDecision(draft));
  };

  const runContent = runCodeContentOf(confirmation);
  const runCode =
    brief === null
      ? runCodeView(
          { tool, server, args, scriptCode: runContent?.script?.code },
          tools,
        )
      : null;
  const taskRows = taskRowsOf(
    confirmation,
    argLabels ?? {},
    tAgents('taskCard.subtasks'),
  );
  const recordHeadingText =
    record === null
      ? null
      : record.action === 'create'
        ? tAgents('recordCard.create', { kind: record.kind })
        : tAgents(
            record.action === 'edit' ? 'recordCard.edit' : 'recordCard.delete',
            { name: record.previous?.name ?? toolName },
          );
  const groupName =
    brief !== null
      ? tAgents('decision.groupBrief', { question: brief.text.question })
      : tAgents('decision.groupAction', {
          tool: recordHeadingText ?? toolName,
        });

  const errorLine = failed && (
    <ErrorLine>{tAgents('decision.sendFailed')}</ErrorLine>
  );

  const origin = <OriginLabel confirmation={confirmation} byChat={byChat} />;

  const heading = brief && (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h3 className="text-heading font-semibold break-words">
        {tAgents('brief.titleNamed', { name: brief.deepAgent })}
      </h3>
      <BriefRecordLabel deepAgentName={brief.deepAgent} />
    </div>
  );

  let body: ReactNode;
  let actions: ReactNode;

  if (steps !== null) {
    body = (
      <>
        {origin}
        <StepsBody title={toolName} steps={steps} />
      </>
    );
    actions = (
      <>
        <ApprovalButton
          label={tAgents('actionPlan.approve')}
          variant="default"
          pressed={pressed === 'approve'}
          busy={busy}
          onClick={() => void decide('approve', APPROVE)}
        />
        <ApprovalButton
          label={tAgents('decision.reject')}
          variant="outline"
          pressed={pressed === 'reject'}
          busy={busy}
          onClick={() => void decide('reject', REJECT)}
        />
      </>
    );
  } else if (record !== null) {
    const primary = {
      create: 'recordCard.createButton',
      edit: 'recordCard.saveButton',
      delete: 'recordCard.deleteButton',
    } as const;
    body = (
      <>
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="text-heading font-semibold break-words">
            {recordHeadingText}
          </h3>
          {/* MC-24: a record every user will see says so before the approval (DA-11). */}
          {record.system && (
            <StateBadge variant="source">
              {tAgents('recordCard.system')}
            </StateBadge>
          )}
        </div>
        <RecordDecisionBody card={record} />
      </>
    );
    actions = (
      <>
        <ApprovalButton
          label={tAgents(primary[record.action])}
          variant={record.action === 'delete' ? 'destructive' : 'default'}
          pressed={pressed === 'approve'}
          busy={busy}
          onClick={() => void decide('approve', APPROVE)}
        />
        <ApprovalButton
          label={tAgents('decision.reject')}
          variant="outline"
          pressed={pressed === 'reject'}
          busy={busy}
          onClick={() => void decide('reject', REJECT)}
        />
      </>
    );
  } else if (brief === null) {
    const edit = action === undefined ? null : fileEditOf(tool, args);
    const command = action === undefined ? null : commandOf(tool, args);
    // decision-card.md, «Действие»: on the library's confirmation card — the action as its title, the technical name
    // as its subtitle, the arguments as its details.
    body = (
      <>
        {origin}
        <ApprovalCardSummary
          title={
            <>
              <span className="text-foreground min-w-0 text-ui font-medium break-words">
                {toolName}
              </span>
              {toolTitle === undefined && server !== null && (
                <span className="text-muted-foreground shrink-0 text-caption font-medium">
                  · {server}
                </span>
              )}
            </>
          }
          // A built-in tool's title stands alone, without the technical line (decision-card.md, part 4); a saved
          // script reads by its description, a plugin's action names its plugin.
          subtitle={
            action !== undefined
              ? pluginName(common.builtinNames, action.plugin)
              : toolTitle !== undefined && server !== null
                ? `${tool} · ${server}`
                : runContent?.script?.description
          }
        >
          {edit !== null ? (
            <FileEditDetails {...edit} labels={argLabels} />
          ) : command !== null ? (
            <ProgramDetails
              command={command}
              onThisComputer={!elsewhere}
              labels={argLabels}
            />
          ) : (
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
          )}
          {runContent !== null && <CanCallList items={runContent.canCall} />}
        </ApprovalCardSummary>
      </>
    );
    // IM-04: the three answers of the confirmation card — approve, allow in this conversation, reject.
    actions = (
      <>
        <ApprovalActions
          busy={busy}
          unavailableBy={elsewhere ? elsewhereId : undefined}
          allowOnce={{
            label: tAgents('decision.approve'),
            pressed: pressed === 'approve',
            onClick: () => void decide('approve', APPROVE),
          }}
          alwaysAllow={
            thirdAnswer
              ? {
                  label: tAgents('decision.allowInConversation'),
                  pressed: pressed === 'allow',
                  onClick: () => void decide('allow', ALLOW_IN_CONVERSATION),
                }
              : undefined
          }
          deny={{
            label: tAgents('decision.reject'),
            pressed: pressed === 'reject',
            onClick: () => void decide('reject', REJECT),
          }}
        />
        {elsewhere && (
          <p
            id={elsewhereId}
            className="text-muted-foreground w-full text-caption"
          >
            {tAgents('decision.otherDesktop')}
          </p>
        )}
      </>
    );
  } else if (editing) {
    const values = draft;
    const errorId = `${fieldId}-question-error`;
    body = (
      <>
        {heading}
        <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
          {BRIEF_PARTS.map((field) => {
            const id = `${fieldId}-${field}`;
            const invalid = field === 'question' && emptyQuestion;
            return (
              <div key={field} className="flex flex-col gap-1">
                <label
                  htmlFor={id}
                  className="text-muted-foreground text-caption font-medium"
                >
                  {tAgents(`brief.${field}`)}
                </label>
                <Textarea
                  id={id}
                  ref={field === 'question' ? fieldRef : undefined}
                  value={values[field]}
                  disabled={busy}
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? errorId : undefined}
                  onChange={(event) => changeField(field, event.target.value)}
                  className="min-h-0 text-ui"
                />
                {invalid && (
                  <p
                    id={errorId}
                    className="text-destructive text-caption font-medium"
                  >
                    {tAgents('decision.emptyQuestion')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </>
    );
    actions = (
      <>
        <ApprovalButton
          label={tAgents('decision.launchEdited')}
          variant="default"
          pressed={pressed === 'launchEdited'}
          busy={busy}
          onClick={launchEdited}
        />
        <ApprovalButton
          label={tAgents('decision.cancelEdit')}
          variant="outline"
          pressed={false}
          busy={busy}
          onClick={cancel}
        />
      </>
    );
  } else {
    body = (
      <>
        {heading}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {BRIEF_PARTS.map((field) => (
            <div key={field} className="contents">
              <dt className="text-muted-foreground pt-0.5 text-caption font-medium">
                {tAgents(`brief.${field}`)}
              </dt>
              <dd className="text-foreground text-ui break-words whitespace-pre-wrap">
                {brief.text[field]}
              </dd>
            </div>
          ))}
        </dl>
      </>
    );
    actions = (
      <>
        <ApprovalButton
          label={tAgents('decision.launch')}
          variant="default"
          pressed={pressed === 'launch'}
          busy={busy}
          onClick={() => void decide('launch', launchDecision(brief.text))}
        />
        <ApprovalButton
          label={tAgents('decision.edit')}
          variant="outline"
          pressed={false}
          busy={busy}
          onClick={startEdit}
          buttonRef={(element) => {
            editButtonRef.current = element;
          }}
        />
        <ApprovalButton
          label={tAgents('decision.reject')}
          variant="ghost"
          pressed={pressed === 'reject'}
          busy={busy}
          onClick={() => void decide('reject', REJECT)}
        />
      </>
    );
  }

  return (
    <WaitingCard
      label={groupName}
      confirmation={confirmation}
      state={editing ? 'editing' : 'open'}
      // A record's buttons, and the three answers, stand in a full-width column below 480 px
      // (decision-card.md, Sizes; UXRD Responsive, the IM-04 card).
      narrow={record !== null || thirdAnswer ? 'column' : 'row'}
      body={
        <>
          {body}
          {/* Mounted here, outside the branches, so editing and back keep the one read. */}
          {brief !== null && (
            <SelfLearningNote deepAgentName={brief.deepAgent} />
          )}
          {errorLine}
        </>
      }
      actions={actions}
    />
  );
}
