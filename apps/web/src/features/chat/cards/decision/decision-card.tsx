'use client';

import { useId, useState, type ReactNode } from 'react';
import { useMessages, useTranslations } from 'next-intl';
import {
  AGENTS_TOOL_CONFIRMATION,
  type Confirmation,
  type DecisionRequest,
} from '@overture-os/contracts';
import {
  DecisionButton,
  ErrorLine,
  OriginLabel,
  useCardEdit,
  useDecisionSend,
  WaitingCard,
  type WaitingCardProps,
} from '@/features/chat/cards/card-parts';
import { ValueRows } from '@/features/chat/cards/value-rows';
import { Textarea } from '@/components/ui/textarea';
import { StateBadge } from '@/components/state-badge';
import { BRIEF_PARTS } from '@/lib/agent-format';
import { toolCallLabels } from '@/i18n/builtin-name';
import { runCodeView } from '@/features/chat/cards/run-code';
import { valueRows } from '@/features/chat/cards/value-row-format';
import {
  type BriefField,
  BriefHeading,
  type BriefText,
  SelfLearningNote,
  briefOf,
  pickText,
} from './decision-brief';
import {
  CanCallList,
  StepsBody,
  canCallOf,
  stepsOf,
  taskRowsOf,
} from './decision-call';
import { RecordBody, recordHeading, recordViewOf } from './decision-record';

/**
 * The third answer stands only on an MCP tool's action card — the server takes it on no other (KD-6): a code
 * run and an agent's script come without a server, a brief and a record card are other kinds.
 */
const allowsInConversation = (confirmation: Confirmation): boolean =>
  confirmation.kind === AGENTS_TOOL_CONFIRMATION &&
  confirmation.server !== null;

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
  const record = brief === null ? recordViewOf(confirmation) : null;
  const steps = stepsOf(confirmation);
  const tAgents = useTranslations('agents');
  const tChat = useTranslations('chat');
  const { tools } = useMessages();
  const { tool, server, args } = confirmation;
  const toolTitle = server === null ? undefined : confirmation.toolTitle;
  const { title: toolName, args: argLabels } = toolCallLabels(tools, {
    tool,
    server,
    toolTitle,
    argLabels: confirmation.argLabels,
  });
  const thirdAnswer =
    brief === null &&
    record === null &&
    steps === null &&
    allowsInConversation(confirmation);
  const { pressed, busy, failed, decide, clearFailure } =
    useDecisionSend<Pressed>(onDecide);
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

  const runCode = brief === null ? runCodeView(confirmation, tools) : null;
  const taskRows = taskRowsOf(
    confirmation,
    argLabels ?? {},
    tAgents('taskCard.subtasks'),
  );
  const canCall = canCallOf(confirmation);
  const recordHeadingText =
    record === null ? null : recordHeading(tAgents, record);
  const groupName =
    brief !== null
      ? tAgents('decision.groupBrief', { question: brief.text.question })
      : tAgents('decision.groupAction', {
          tool: recordHeadingText ?? toolName,
        });

  const errorLine = failed && (
    <ErrorLine>{tAgents('decision.sendFailed')}</ErrorLine>
  );

  let body: ReactNode;
  let actions: ReactNode;

  if (steps !== null) {
    body = (
      <>
        <OriginLabel confirmation={confirmation} byChat={byChat} />
        <StepsBody title={toolName} steps={steps} />
      </>
    );
    actions = (
      <>
        <DecisionButton
          label={tAgents('actionPlan.approve')}
          variant="default"
          pressed={pressed === 'approve'}
          busy={busy}
          onClick={() => void decide('approve', APPROVE)}
        />
        <DecisionButton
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
          <h3 className="text-base font-semibold break-words">
            {recordHeadingText}
          </h3>
          {/* MC-24: a record every employee will see says so before the approval (DA-11). */}
          {record.card.system && (
            <StateBadge variant="source">
              {tAgents('recordCard.system')}
            </StateBadge>
          )}
        </div>
        <RecordBody view={record} />
      </>
    );
    actions = (
      <>
        <DecisionButton
          label={tAgents(primary[record.action])}
          variant={record.action === 'delete' ? 'destructive' : 'default'}
          pressed={pressed === 'approve'}
          busy={busy}
          onClick={() => void decide('approve', APPROVE)}
        />
        <DecisionButton
          label={tAgents('decision.reject')}
          variant="outline"
          pressed={pressed === 'reject'}
          busy={busy}
          onClick={() => void decide('reject', REJECT)}
        />
      </>
    );
  } else if (brief === null) {
    body = (
      <>
        <OriginLabel confirmation={confirmation} byChat={byChat} />
        <div className="flex min-w-0 flex-col">
          <p className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-foreground min-w-0 text-sm leading-5 font-medium break-words">
              {toolName}
            </span>
            {toolTitle === undefined && server !== null && (
              <span className="text-muted-foreground shrink-0 text-xs leading-4 font-medium">
                · {server}
              </span>
            )}
          </p>
          {/* A built-in tool's title stands alone, without the technical line (decision-card.md, part 4). */}
          {toolTitle !== undefined && server !== null && (
            <p className="text-muted-foreground text-xs leading-4 font-medium break-words">{`${tool} · ${server}`}</p>
          )}
        </div>
        <ValueRows
          label={tChat('tool.arguments')}
          rows={runCode?.rows ?? taskRows ?? valueRows(args, argLabels)}
          script={runCode?.script}
          raw={typeof args === 'string' ? args : JSON.stringify(args, null, 2)}
          disclosure
          density="ui"
        />
        {canCall !== null && <CanCallList items={canCall} />}
      </>
    );
    // IM-04: with the third answer "Reject" steps down to `ghost`, "Approve" stays the default.
    actions = (
      <>
        <DecisionButton
          label={tAgents('decision.approve')}
          variant="default"
          pressed={pressed === 'approve'}
          busy={busy}
          onClick={() => void decide('approve', APPROVE)}
        />
        {thirdAnswer && (
          <DecisionButton
            label={tAgents('decision.allowInConversation')}
            variant="outline"
            pressed={pressed === 'allow'}
            busy={busy}
            onClick={() => void decide('allow', ALLOW_IN_CONVERSATION)}
          />
        )}
        <DecisionButton
          label={tAgents('decision.reject')}
          variant={thirdAnswer ? 'ghost' : 'outline'}
          pressed={pressed === 'reject'}
          busy={busy}
          onClick={() => void decide('reject', REJECT)}
        />
      </>
    );
  } else if (editing) {
    const values = draft;
    const errorId = `${fieldId}-question-error`;
    body = (
      <>
        <BriefHeading deepAgentName={brief.deepAgent} />
        <div className="flex flex-col gap-2" onKeyDown={onKeyDown}>
          {BRIEF_PARTS.map((field) => {
            const id = `${fieldId}-${field}`;
            const invalid = field === 'question' && emptyQuestion;
            return (
              <div key={field} className="flex flex-col gap-1">
                <label
                  htmlFor={id}
                  className="text-muted-foreground text-xs leading-4 font-medium"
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
                  className="min-h-0 text-sm leading-5 md:text-sm"
                />
                {invalid && (
                  <p
                    id={errorId}
                    className="text-destructive text-xs leading-4 font-medium"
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
        <DecisionButton
          label={tAgents('decision.launchEdited')}
          variant="default"
          pressed={pressed === 'launchEdited'}
          busy={busy}
          onClick={launchEdited}
        />
        <DecisionButton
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
        <BriefHeading deepAgentName={brief.deepAgent} />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {BRIEF_PARTS.map((field) => (
            <div key={field} className="contents">
              <dt className="text-muted-foreground pt-0.5 text-xs leading-4 font-medium">
                {tAgents(`brief.${field}`)}
              </dt>
              <dd className="text-foreground text-sm leading-5 break-words whitespace-pre-wrap">
                {brief.text[field]}
              </dd>
            </div>
          ))}
        </dl>
      </>
    );
    actions = (
      <>
        <DecisionButton
          label={tAgents('decision.launch')}
          variant="default"
          pressed={pressed === 'launch'}
          busy={busy}
          onClick={() => void decide('launch', launchDecision(brief.text))}
        />
        <DecisionButton
          label={tAgents('decision.edit')}
          variant="outline"
          pressed={false}
          busy={busy}
          onClick={startEdit}
          buttonRef={(element) => {
            editButtonRef.current = element;
          }}
        />
        <DecisionButton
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
      column={record !== null || thirdAnswer}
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
