'use client';

import { useId, useState, type ReactNode } from 'react';
import {
  useFormatter,
  useLocale,
  useMessages,
  useTranslations,
} from 'next-intl';
import {
  RunCodeConfirmationContentSchema,
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  isCodeRunCall,
  LIBRARY_RECORD_CONFIRMATION,
  MANAGE_TASK_TOOL,
  ProposeStepsArgsSchema,
  TaskConfirmationContentSchema,
  type AnswerToolCall,
  type Confirmation,
  type DecisionRequest,
  type LibraryRecordCard,
  type RunCodeConfirmationContent,
  type TestRunSummary,
} from '@overture-os/contracts';
import {
  CircleCheckIcon,
  CircleMinusIcon,
  InfoIcon,
  ListChecks,
  UserSearch,
} from 'lucide-react';
import { z } from 'zod';
import {
  CardHeader,
  DecisionButton,
  ErrorLine,
  frameClass,
  OriginLabel,
  useCardEdit,
  useDecisionSend,
  WaitingCard,
  type Outcome,
  type WaitingCardProps,
} from '@/features/chat/cards/card-parts';
import { useRecordNamed } from '@/features/chat/cards/run-card';
import { ValueRows } from '@/features/chat/cards/value-rows';
import { DefinitionView } from '@/features/library/definition-view';
import { RecordLabel, useLiveRecord } from '@/features/library/record-label';
import { useInChat } from '@/features/library/use-in-chat';
import { useShellServices } from '@/features/shell/shell-actions';
import { StateBadge } from '@/components/state-badge';
import { Textarea } from '@/components/ui/textarea';
import { useResource } from '@/hooks/use-resource';
import { useStore } from 'zustand';
import { BRIEF_PARTS } from '@/lib/agent-format';
import { builtinName, toolCallLabels } from '@/i18n/builtin-name';
import { formatListTime } from '@/i18n/formats';
import { runCodeView } from '@/features/chat/cards/run-code';
import {
  valueRows,
  type ValueRow,
} from '@/features/chat/cards/value-row-format';
import { describeApiError } from '@/lib/api/api-request';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  planPart,
  recordCardOf,
  type OfferPartData,
  type PlanPartData,
} from '@/features/chat/feed/to-feed';
import { readEntry } from '@/features/chat/feed/read-entry';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { TabState } from '@/features/shell/workspace/tab-state';
import type { Resource } from '@/hooks/use-resource';
import { libraryApi } from '@/features/library/library-api';
import { describeLibraryError } from '@/features/library/library-errors';
import {
  briefTitleName,
  changedFields,
  type RecordDefinition,
} from '@/features/library/record-rules';
import { logger } from '@/lib/logger';
import { recordPath } from '@/lib/shell-route';
import { NEW_THREAD_TARGET } from '@/features/chat/composer-seed';
import type { AgentsTranslator } from '@/i18n/catalog';

type CanCall = RunCodeConfirmationContent['canCall'];

/**
 * The "Can call" list of a code run's request, in the order the platform gave it (KD-6); null for
 * any other request and for content outside the contract — such a run does not start (DC-16).
 */
function canCallOf(confirmation: Confirmation): CanCall | null {
  if (!isCodeRunCall(confirmation.tool, confirmation.server)) return null;
  const content = RunCodeConfirmationContentSchema.safeParse(
    confirmation.content,
  );
  if (!content.success) {
    logger.warn('[web-feed] code run confirmation outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  return content.data.canCall;
}

/**
 * A `manage_task` delete or delegation as rows (tracker-chat design-extras.md, «Содержимое карточки подтверждения»):
 * the action, the task, the count of its subtasks or the agent and the note, from the content its `review` gave. Null
 * for any other request and for content outside the contract: the card then shows the raw arguments.
 */
function taskRowsOf(
  confirmation: Confirmation,
  labels: Readonly<Record<string, string>>,
  subtasksLabel: string,
): ValueRow[] | null {
  if (confirmation.tool !== MANAGE_TASK_TOOL || confirmation.server !== null)
    return null;
  const content = TaskConfirmationContentSchema.safeParse(confirmation.content);
  if (!content.success) {
    logger.warn('[web-feed] task confirmation outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  const card = content.data;
  const text = (key: string, label: string, value: string): ValueRow => ({
    key,
    label,
    value: { kind: 'text', text: value },
  });
  const head: ValueRow[] = [
    {
      key: 'action',
      label: labels.action ?? 'action',
      value: { kind: 'message', key: `taskCard.${card.action}` },
    },
    text('taskId', labels.taskId ?? 'taskId', card.title),
  ];
  if (card.action === 'delete')
    return card.subtasks === 0
      ? head
      : [...head, text('subtasks', subtasksLabel, String(card.subtasks))];
  return [
    ...head,
    {
      key: 'agentId',
      label: labels.agentId ?? 'agentId',
      value:
        card.agent === null
          ? { kind: 'message', key: 'taskCard.chatAgent' }
          : { kind: 'text', text: card.agent },
    },
    ...(card.note === null
      ? []
      : [text('note', labels.note ?? 'note', card.note)]),
  ];
}

/**
 * Part 8 of decision-card.md: the tools a code run can call, one phrase per line "{name} — changes" or
 * "— reads"; the mark is a word, weight only helps. The same in every state of the card (KD-7).
 */
function CanCallList({ items }: { items: CanCall }) {
  const t = useTranslations('agents.runCode.canCall');
  const titleId = useId();
  return (
    <div data-slot="can-call" className="flex flex-col gap-1">
      <p
        id={titleId}
        className="text-muted-foreground text-xs leading-4 font-medium"
      >
        {t('title')}
      </p>
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm leading-5">{t('none')}</p>
      ) : (
        <>
          <ul aria-labelledby={titleId} className="flex flex-col gap-0.5">
            {items.map(({ name, changes }) => (
              <li key={name} className="text-sm leading-5">
                <span className="text-foreground font-mono text-[13px] leading-5 break-all">
                  {name}
                </span>
                {' — '}
                <span
                  className={
                    changes
                      ? 'text-foreground font-medium'
                      : 'text-muted-foreground'
                  }
                >
                  {t(changes ? 'changes' : 'reads')}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs leading-4 font-medium">
            {t('note')}
          </p>
        </>
      )}
    </div>
  );
}

type BriefField = (typeof BRIEF_PARTS)[number];
type BriefText = Record<BriefField, string>;

/**
 * `start_deep_agent` arguments as the confirmation carries them, and the brief card content of the same
 * shape: the deep agent's name travels inside `args` and goes back unchanged with the three fields
 * (design-runtime.md).
 */
const BriefSchema = z.object({
  deepAgent: z.string().min(1),
  question: z.string(),
  boundaries: z.string(),
  result: z.string(),
});

/** The call's files (conversation-files KD-6): an edited brief sends them back unchanged, the card does not show them. */
const BriefArgsSchema = BriefSchema.extend({
  files: z.array(z.string()).optional(),
});

type Brief = {
  deepAgent: string;
  files: readonly string[] | undefined;
  text: BriefText;
};

const pickText = (value: BriefText): BriefText => ({
  question: value.question,
  boundaries: value.boundaries,
  result: value.result,
});

/**
 * The brief of an `agents.brief` confirmation; null when the shape is not the built one, and the card
 * then shows the request as an action (tool and arguments), which can still be decided.
 */
function briefOf(confirmation: Confirmation): Brief | null {
  if (confirmation.kind !== AGENTS_BRIEF_CONFIRMATION) return null;
  const args = BriefArgsSchema.safeParse(confirmation.args);
  const content = BriefSchema.safeParse(confirmation.content);
  if (!args.success || !content.success) {
    logger.warn('[web-feed] brief confirmation outside the contract', {
      decisionId: confirmation.decisionId,
      argsValid: args.success,
      contentValid: content.success,
    });
    return null;
  }
  return {
    deepAgent: args.data.deepAgent,
    files: args.data.files,
    text: pickText(content.data),
  };
}

/**
 * The steps of an `agents.action_plan` card (`content.steps`, turn-context KD-3); null for any other request. Content
 * outside the contract is warned about, and the card then shows the request as an action, which can still be decided.
 */
function stepsOf(confirmation: Confirmation): string[] | null {
  if (confirmation.kind !== AGENTS_ACTION_PLAN_CONFIRMATION) return null;
  const content = ProposeStepsArgsSchema.safeParse(confirmation.content);
  if (!content.success) {
    logger.warn('[web-feed] action plan confirmation outside the contract', {
      decisionId: confirmation.decisionId,
    });
    return null;
  }
  return content.data.steps;
}

/**
 * The body of «Proposed steps» (decision-card.md, Variants; UXRD TC-03): the title from the tool's label, the steps
 * as the agent wrote them in a numbered list, never cut, and the MC-5 hint under them.
 */
function StepsBody({ title, steps }: { title: string; steps: string[] }) {
  const t = useTranslations('agents.actionPlan');
  return (
    <>
      <h3 className="text-base font-semibold break-words">{title}</h3>
      <ol className="marker:text-muted-foreground flex list-decimal flex-col gap-1 ps-5 marker:text-xs marker:tabular-nums">
        {steps.map((step, index) => (
          <li
            key={index}
            className="text-foreground text-sm leading-5 break-words whitespace-pre-wrap"
          >
            {step}
          </li>
        ))}
      </ol>
      <p className="text-muted-foreground text-xs leading-4 font-medium">
        {t('hint')}
      </p>
    </>
  );
}

/**
 * The third answer stands only on an MCP tool's action card — the server takes it on no other (KD-6): a code
 * run and an agent's script come without a server, a brief and a record card are other kinds.
 */
const allowsInConversation = (confirmation: Confirmation): boolean =>
  confirmation.kind === AGENTS_TOOL_CONFIRMATION &&
  confirmation.server !== null;

/** A record card as it reads: the definition after a create or an edit, the saved one before an edit or a delete. */
type RecordView =
  | { action: 'create'; card: LibraryRecordCard; next: RecordDefinition }
  | {
      action: 'edit';
      card: LibraryRecordCard;
      previous: RecordDefinition;
      next: RecordDefinition;
    }
  | { action: 'delete'; card: LibraryRecordCard; previous: RecordDefinition };

function definitionOf(
  card: LibraryRecordCard,
  side: 'next' | 'previous',
): RecordDefinition | null {
  if (card.kind === 'agent') {
    const text = card[side];
    return text === null
      ? null
      : {
          name: text.name,
          description: text.description,
          kind: 'agent',
          content: text.content,
        };
  }
  const text = card[side];
  return text === null
    ? null
    : {
        name: text.name,
        description: text.description,
        kind: 'deep_agent',
        content: text.content,
      };
}

/**
 * The record of a `library.record` confirmation (DA-11); null for any other request. Content outside the contract
 * is warned about, and the card then shows the request as an action (tool and arguments), which can still be decided.
 */
function recordViewOf(confirmation: Confirmation): RecordView | null {
  if (confirmation.kind !== LIBRARY_RECORD_CONFIRMATION) return null;
  const card = recordCardOf(confirmation);
  const next = card === null ? null : definitionOf(card, 'next');
  const previous = card === null ? null : definitionOf(card, 'previous');
  if (card?.action === 'create' && next !== null)
    return { action: 'create', card, next };
  if (card?.action === 'edit' && next !== null && previous !== null)
    return { action: 'edit', card, previous, next };
  if (card?.action === 'delete' && previous !== null)
    return { action: 'delete', card, previous };
  logger.warn('[web-feed] record confirmation outside the contract', {
    decisionId: confirmation.decisionId,
  });
  return null;
}

/** MC-24: "Create agent", "Change “{name}”", "Delete “{name}”" — the action in words, the saved name. */
function recordHeading(t: AgentsTranslator, view: RecordView): string {
  if (view.action === 'create')
    return t('recordCard.create', { kind: view.card.kind });
  return t(view.action === 'edit' ? 'recordCard.edit' : 'recordCard.delete', {
    name: view.previous.name,
  });
}

/**
 * The body of "Record" (decision-card.md, Variants): the name and the definition in its card variant on a create; the
 * definition in its edit variant with what the edit changes on an edit — a new name stands above it, marked, since the
 * definition has no name row; the record label, its description and the phrase on a delete.
 */
function RecordBody({ view }: { view: RecordView }) {
  const t = useTranslations('agents.recordCard');
  if (view.action === 'create') {
    return (
      <>
        <p className="text-foreground text-sm leading-5 font-medium break-words">
          {view.next.name}
        </p>
        <DefinitionView
          definition={view.next}
          missingRights={[]}
          variant="card"
        />
      </>
    );
  }
  if (view.action === 'edit') {
    return (
      <>
        {view.previous.name !== view.next.name && (
          <p className="text-foreground flex flex-wrap items-center gap-1.5 text-sm leading-5 font-medium break-words">
            {view.next.name}
            <StateBadge variant="source">{t('changed')}</StateBadge>
          </p>
        )}
        <DefinitionView
          definition={view.next}
          missingRights={[]}
          variant="edit"
          changes={changedFields(view.previous, view.next)}
        />
      </>
    );
  }
  return (
    <>
      <RecordLabel
        chip={{
          id: view.card.recordId,
          kind: view.card.kind,
          name: view.previous.name,
        }}
        variant="under"
      />
      <p className="text-foreground text-sm leading-5 break-words whitespace-pre-wrap">
        {view.previous.description}
      </p>
      <p className="text-muted-foreground text-xs leading-4 font-medium">
        {t('deleteNote', { kind: view.card.kind })}
      </p>
    </>
  );
}

type Pressed = 'approve' | 'allow' | 'reject' | 'launch' | 'launchEdited';

const APPROVE: DecisionRequest = { approve: true };
const REJECT: DecisionRequest = { approve: false };
const ALLOW_IN_CONVERSATION: DecisionRequest = {
  approve: true,
  allowInConversation: true,
};

/**
 * RN-05, deep-agents MC-22: "Brief · {name}" by the name of the brief's content (design-web.md);
 * under it the label of the deep agent record that name starts, from the live list (the
 * run's origin does not exist before the confirmation), none for a temporary one.
 */
function BriefHeading({ deepAgentName }: { deepAgentName: string }) {
  const locale = useLocale();
  const tLibrary = useTranslations('library');
  const found = useRecordNamed('deep_agent', deepAgentName);
  const live =
    found == null ? found : { ...found, name: builtinName(found, locale) };
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h3 className="text-base font-semibold break-words">
        {briefTitleName(tLibrary, deepAgentName)}
      </h3>
      {live != null && (
        <RecordLabel
          summary={live}
          variant="under"
          href={recordPath(live.id)}
        />
      )}
    </div>
  );
}

/**
 * SL-02, MC-9 (self-learning design-web.md, KD-6) for the deep agent record the brief's name starts; a
 * temporary deep agent has no record and learns nothing, so it has no line.
 */
function SelfLearningNote({ deepAgentName }: { deepAgentName: string }) {
  const found = useRecordNamed('deep_agent', deepAgentName);
  return found == null ? null : <SelfLearningLine deepAgentId={found.id} />;
}

/**
 * The summary in the library list carries no content, so the deep agent's record is read once on mount. While
 * the read is in flight, when it fails (the log is `useResource`'s) and when the flag is off there is no line,
 * and the card decides as before (DC-4).
 */
function SelfLearningLine({ deepAgentId }: { deepAgentId: string }) {
  const t = useTranslations('agents');
  const record = useResource(
    () => libraryApi.get(deepAgentId),
    deepAgentId,
    'library',
  );
  const learns =
    record.data?.kind === 'deep_agent' && record.data.content.selfLearning;
  if (!learns) return null;
  return (
    <p className="text-foreground flex items-start gap-1.5 text-xs leading-4 font-medium">
      <InfoIcon aria-hidden className="text-info mt-px size-3.5 shrink-0" />
      {t('decision.selfLearning')}
    </p>
  );
}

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
        <h3 className="text-base font-semibold break-words">
          {recordHeadingText}
        </h3>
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

/**
 * Flow 2 "Take this agent" (the offer card and the line instead of the field): the take route, then the agent's
 * chip in the field of the conversation it returns — a new chat without one. Rejects with the refusal, logged here.
 */
export function useTakeAgent(): () => Promise<void> {
  const inChat = useInChat();
  const testRunId = useFeedSelector(
    (state) => state.view?.training?.trainingId ?? null,
    null,
  );
  return async () => {
    if (testRunId === null) return;
    try {
      const { threadId, record } = await libraryApi.takeTestRun(testRunId);
      inChat({ record }, threadId ?? NEW_THREAD_TARGET);
    } catch (error) {
      logger.warn('chat: test run take refused', {
        testRunId,
        failure: describeApiError(error),
      });
      throw error;
    }
  };
}

/**
 * A button of the trainer's cards: its pressed state, and the card's error line when the action fails — the
 * refusal's own text, or decision-card part 9. The outcome comes with the re-read, never from the button (KD-3).
 */
function useCardAction<Which extends string>() {
  const [pressed, setPressed] = useState<Which | null>(null);
  const [failure, setFailure] = useState<ReactNode>(null);
  const run = async (
    which: Which,
    action: () => Promise<void>,
    failureText: (error: unknown) => ReactNode,
  ): Promise<void> => {
    if (pressed !== null) return;
    setPressed(which);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(failureText(error));
    } finally {
      setPressed(null);
    }
  };
  return { pressed, failure, run };
}

/** The buttons of a trainer's card: a full-width column below 480 px (decision-card.md, Sizes). */
const TRAINER_ACTIONS_CLASS =
  'flex flex-wrap items-center gap-2 max-[30rem]:flex-col max-[30rem]:items-stretch';
const HINT_CLASS = 'text-muted-foreground text-xs leading-4 font-medium';

/** "There is a similar agent" (CT-07, MC-15): the agent found by the trainer; "Create a new one" answers as a message would. */
function OfferCard({ data }: { data: OfferPartData }) {
  const t = useTranslations('chat.testRun.offer');
  const tAgents = useTranslations('agents');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const feed = useFeed();
  const take = useTakeAgent();
  const action = useCardAction<'take' | 'create'>();
  const { offer } = data;
  // The agent passes the chip rule, so it is in the employee's library list once that is read (KD-4).
  const live = useLiveRecord(offer.agentId);

  const time = formatListTime(format, offer.at ?? data.createdAt);
  const outcome: Outcome | null =
    offer.state === 'taken'
      ? {
          kind: 'approved',
          text: t('taken', { time }),
          Icon: CircleCheckIcon,
          tone: 'text-success',
        }
      : offer.state === 'declined'
        ? {
            kind: 'rejected',
            text: t('declined', { time }),
            Icon: CircleMinusIcon,
            tone: 'text-muted-foreground',
          }
        : null;
  const busy = action.pressed !== null;
  return (
    <div
      role="group"
      aria-label={tAgents('decision.groupAction', { tool: t('title') })}
      data-slot="decision-card"
      data-variant="offer"
      className={frameClass(outcome)}
    >
      <CardHeader outcome={outcome} createdAt={data.createdAt} />
      <h3 className="text-base font-semibold">{t('title')}</h3>
      {live != null && (
        <RecordLabel summary={live} variant="row" href={recordPath(live.id)} />
      )}
      {action.failure !== null && outcome === null && (
        <ErrorLine>{action.failure}</ErrorLine>
      )}
      {offer.state === 'waiting' && (
        <>
          <div className={TRAINER_ACTIONS_CLASS}>
            <DecisionButton
              label={t('take')}
              variant="default"
              pressed={action.pressed === 'take'}
              busy={busy}
              onClick={() =>
                void action.run(
                  'take',
                  take,
                  (error) =>
                    describeLibraryError(tErrors, error, { where: 'take' })
                      .text,
                )
              }
            />
            <DecisionButton
              label={t('create')}
              variant="outline"
              pressed={action.pressed === 'create'}
              busy={busy}
              onClick={() =>
                void action.run(
                  'create',
                  async () => feed?.send(t('create'), undefined, QUIET),
                  () => tAgents('decision.sendFailed'),
                )
              }
            />
          </div>
          <p className={HINT_CLASS}>{t('hint')}</p>
        </>
      )}
    </div>
  );
}

/** A card's button sends an ordinary message; its refusal stays on the card (plan Notes 3.6). */
const QUIET = { quiet: true };

/** "Plan" (CT-08, MC-16): the agent the trainer will create and its tests; "Create and test" answers as a message would. */
function PlanCard({ data }: { data: PlanPartData }) {
  const t = useTranslations('chat.testRun.plan');
  const tAgents = useTranslations('agents');
  const format = useFormatter();
  const feed = useFeed();
  const action = useCardAction<'confirm'>();
  const { currentUser } = useShellServices();
  const capUsd = useStore(
    currentUser,
    (state) => state.user?.trainingCapUsd ?? null,
  );
  const { plan } = data;
  const outcome: Outcome | null =
    plan.state === 'confirmed'
      ? {
          kind: 'approved',
          text: t('confirmed', {
            time: formatListTime(format, plan.at ?? data.createdAt),
          }),
          Icon: CircleCheckIcon,
          tone: 'text-success',
        }
      : plan.state === 'replaced'
        ? {
            kind: 'rejected',
            text: t('replaced'),
            Icon: CircleMinusIcon,
            tone: 'text-muted-foreground',
          }
        : null;
  const title = t('title', { name: data.name });
  const rows: [string, ReactNode][] = [
    [t('what'), data.description],
    [
      t('servers'),
      data.servers.length === 0 ? t('noServers') : data.servers.join(', '),
    ],
    [
      t('tests'),
      <ol key="tests" className="flex list-decimal flex-col gap-1 ps-5">
        {data.tests.map((test, index) => (
          <li key={index}>
            <p className="whitespace-pre-wrap">{test.task}</p>
            <p className="text-muted-foreground whitespace-pre-wrap">
              {t('expected', { result: test.expected })}
            </p>
          </li>
        ))}
      </ol>,
    ],
  ];
  return (
    <div
      role="group"
      aria-label={tAgents('decision.groupAction', { tool: title })}
      data-slot="decision-card"
      data-variant="plan"
      className={frameClass(outcome)}
    >
      <CardHeader outcome={outcome} createdAt={data.createdAt} />
      <h3 className="text-base font-semibold break-words">{title}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 max-[30rem]:grid-cols-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground pt-0.5 text-xs leading-4 font-medium">
              {label}
            </dt>
            <dd className="text-foreground text-sm leading-5 break-words whitespace-pre-wrap">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {capUsd !== null && (
        <p className={HINT_CLASS}>
          {t('note', { cap: format.number(capUsd, 'usd') })}
        </p>
      )}
      {action.failure !== null && outcome === null && (
        <ErrorLine>{action.failure}</ErrorLine>
      )}
      {plan.state === 'waiting' && (
        <>
          <div className={TRAINER_ACTIONS_CLASS}>
            <DecisionButton
              label={t('confirm')}
              variant="default"
              pressed={action.pressed === 'confirm'}
              busy={action.pressed !== null}
              onClick={() =>
                void action.run(
                  'confirm',
                  async () => feed?.send(t('confirm'), undefined, QUIET),
                  () => tAgents('decision.sendFailed'),
                )
              }
            />
          </div>
          <p className={HINT_CLASS}>{t('hint')}</p>
        </>
      )}
    </div>
  );
}

/** The trainer's plan in the feed (compact-card.md, «План тренера»): its title, "Trainer's plan" and «Открыть». */
export function PlanCompact({
  data,
  onOpen,
}: {
  data: PlanPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat');
  return (
    <CompactCard
      Icon={ListChecks}
      name={t('testRun.plan.title', { name: data.name })}
      line={t('compactCard.trainerPlan')}
      onOpen={onOpen}
    />
  );
}

/** The similar agent in the feed (compact-card.md, «Похожий агент»): the agent's name, "Similar agent · {author}". */
export function OfferCompact({
  data,
  onOpen,
}: {
  data: OfferPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat');
  const live = useLiveRecord(data.offer.agentId);
  const author = live?.author?.name ?? null;
  return (
    <CompactCard
      Icon={UserSearch}
      name={live?.name ?? t('testRun.offer.title')}
      line={
        author === null
          ? t('compactCard.similarAgentNoAuthor')
          : t('compactCard.similarAgent', { author })
      }
      onOpen={onOpen}
    />
  );
}

/** A trainer's card in a tab: the answer's `seq` and the call (feed-widgets «Вид вкладки»). */
type TrainerCardKey = { seq: number; callId: string };

type ReadCall = { call: AnswerToolCall; createdAt: string };

/** The trainer's call in its answer of the conversation; null when no such call stands there. */
async function readCall(
  threadId: string,
  { seq, callId }: TrainerCardKey,
): Promise<ReadCall | null> {
  const read = await readEntry({ kind: 'thread', threadId }, seq);
  if (read?.entry.kind !== 'model_answer') return null;
  const call = read.entry.content.toolCalls.find((c) => c.callId === callId);
  return call === undefined ? null : { call, createdAt: read.entry.createdAt };
}

function useTrainerCall(
  threadId: string | null,
  key: TrainerCardKey,
): Resource<ReadCall | null> {
  return useResource(
    () => (threadId === null ? Promise.resolve(null) : readCall(threadId, key)),
    `${threadId ?? ''}|${key.seq}|${key.callId}`,
    'chat',
  );
}

/** The test run's summary of the conversation on screen: the cards' states, live with the feed. */
const useRun = (): TestRunSummary | null =>
  useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' ? (state.view.training?.run ?? null) : null,
    null,
  );

/** A read call joined with the run's live state; null — the item is gone. */
function joined<T>(
  read: Resource<ReadCall | null>,
  join: (call: ReadCall) => T | null,
): Resource<T | null> {
  return {
    ...read,
    data:
      read.data === undefined
        ? undefined
        : read.data === null
          ? null
          : join(read.data),
  };
}

function usePlan(
  threadId: string | null,
  key: TrainerCardKey,
): Resource<PlanPartData | null> {
  const run = useRun();
  const plan = run?.plans.find((p) => p.callId === key.callId);
  return joined(useTrainerCall(threadId, key), ({ call, createdAt }) =>
    plan === undefined
      ? null
      : planPart(plan, call, { createdAt, seq: key.seq }),
  );
}

/** FW-05: the plan tab — the whole decision card with its buttons; its outcome comes with the conversation (AC-04.4). */
export function PlanTab({
  threadId,
  plan,
  onClose,
}: {
  threadId: string | null;
  plan: TrainerCardKey;
  onClose: () => void;
}) {
  const read = usePlan(threadId, plan);
  return (
    <TabState resource={read} gone="other" onClose={onClose}>
      {(data) => <PlanCard data={data} />}
    </TabState>
  );
}

function useOffer(
  threadId: string | null,
  key: TrainerCardKey,
): Resource<OfferPartData | null> {
  const run = useRun();
  const offer = run?.offer?.callId === key.callId ? run.offer : null;
  return joined(useTrainerCall(threadId, key), ({ createdAt }) =>
    offer === null ? null : { offer, createdAt, seq: key.seq },
  );
}

/** FW-05: the offer tab — the whole decision card with its buttons (AC-04.4). */
export function OfferTab({
  threadId,
  offer,
  onClose,
}: {
  threadId: string | null;
  offer: TrainerCardKey;
  onClose: () => void;
}) {
  const read = useOffer(threadId, offer);
  return (
    <TabState resource={read} gone="other" onClose={onClose}>
      {(data) => <OfferCard data={data} />}
    </TabState>
  );
}
