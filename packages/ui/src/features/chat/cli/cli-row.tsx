'use client';

import { useMemo, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import {
  ToolInterruptionSchema,
  type CliCall,
  type CliExecutor,
  type Form,
} from '@overture-os/contracts';
import { cliStepsOf, type FeedPart } from '@overture-os/client';
import { CutLine, FolderResultView } from '../../../folder-result-view';
import { PlanCompact } from '../../../plan';
import { codeRow } from '../../../project-folder-call';
import { field } from '../../../tool-outcome';
import type { CallView, ToolBlockProps } from '../../../tool-progress-row';
import { parsedResult, ReasonParagraph } from '../../../tool-reason';
import { flatRows, type ValueRow } from '../../../value-row-format';
import { RowList, ValueRows } from '../../../value-rows';
import { QuestionReceipt } from '../cards/question-receipt';
import { DocumentMarkdown } from '../content/document-markdown';
import { CopyTextButton } from '../../../copy-text-button';
import { ReasoningBody, ReasoningRoot } from '../thread/reasoning.aui';
import { blockProps, ToolBlock } from '../thread/tool-fallback.aui';
import { cliCallOf } from './cli-call';
import { CLI_COMMANDS } from '../../../cli-commands';
import { editDiffsOf, EditDiffs, type EditDiff } from './cli-edit-diffs';
import { useCli } from './use-cli';

type Translate = ReturnType<typeof useTranslations<'chat.tool'>>;
type Labels = ReturnType<typeof useTranslations<'tools'>>;
type Notice = Extract<CliCall, { name: 'cli_notice' }>['args'];

/** What every row's view is built from. */
type RowContext = {
  t: Translate;
  labels: Labels;
  executor: CliExecutor | null;
  cli: string;
  /** What the CLI returned; null — nothing yet, or nothing at all. */
  result: string | null;
  artifact: unknown;
};

/**
 * The row of a CLI's call: the shared call row with the words and the details of its kind. A closed question the CLI
 * waited on reads as any answered question.
 */
export function CliRow({
  data: call,
  call: part,
}: {
  data: CliCall;
  call: ToolCallMessagePartProps;
}) {
  const answered =
    call.name === 'cli_question' &&
    call.args.waits &&
    (part.approval?.approved !== undefined ||
      part.approval?.resolution !== undefined);
  return answered ? (
    <QuestionReceipt data={call.args.questions} call={part} />
  ) : (
    <CliBlock call={call} block={blockProps(part)} />
  );
}

function CliBlock({ call, block }: { call: CliCall; block: ToolBlockProps }) {
  const t = useTranslations('chat.tool');
  const labels = useTranslations('tools');
  const { executor, cli } = useCli();
  const edited = useMemo(
    () => (call.name === 'cli_edit' ? editDiffsOf(call.args.files) : []),
    [call],
  );
  const context: RowContext = {
    t,
    labels,
    executor,
    cli,
    result:
      typeof block.result === 'string' && block.result !== ''
        ? block.result
        : null,
    artifact: block.artifact,
  };
  return (
    <ToolBlock
      {...block}
      view={{
        title: null,
        subject: null,
        outcomeText: isStoppedWithAnswer(block.artifact)
          ? t('cli.withAnswer')
          : null,
        look: null,
        changes: null,
        note: null,
        ...viewOf(call, edited, context),
      }}
    />
  );
}

const isStoppedWithAnswer = (artifact: unknown): boolean =>
  field(artifact, 'interruption') === ToolInterruptionSchema.enum.with_answer;

const code = (text: string) => ({ text, code: true });
const plain = (text: string) => ({ text, code: false });

/** What a long text is about: its first line without the marks of a heading. */
const firstLine = (text: string): string =>
  text
    .trim()
    .split('\n', 1)[0]
    .replace(/^#+\s+/, '');

/** What each kind of a call shows in its row and under it. */
function viewOf(
  call: CliCall,
  edited: readonly EditDiff[],
  context: RowContext,
): Partial<CallView> & Pick<CallView, 'details'> {
  const { t, labels, cli, artifact } = context;
  const row = (key: string, label: string, text: string): ValueRow => ({
    key,
    label,
    value: { kind: 'text', text },
  });
  const result = <CallResult {...context} />;
  switch (call.name) {
    case 'cli_command': {
      const { command, reason } = call.args;
      const exitCode = field(artifact, 'exitCode');
      return {
        subject: code(firstLine(command)),
        details: (
          <>
            <RowList
              density="data"
              rows={[
                codeRow('command', command, {
                  command: labels('cli_command.args.command'),
                }),
                ...(reason === undefined
                  ? []
                  : [row('reason', labels('cli_command.args.reason'), reason)]),
              ]}
            />
            <FolderResultView
              result={{
                kind: 'program',
                exitCode: typeof exitCode === 'number' ? exitCode : null,
                output: context.result ?? '',
                cut: field(artifact, 'cut') === true,
              }}
            />
          </>
        ),
      };
    }
    case 'cli_read':
      return {
        subject: code(call.args.path),
        details: (
          <>
            <RowList
              density="data"
              rows={[
                codeRow('path', call.args.path, {
                  path: labels('cli_read.args.path'),
                }),
              ]}
            />
            {result}
          </>
        ),
      };
    case 'cli_search': {
      const { query, path } = call.args;
      return {
        subject: plain(query),
        details: (
          <>
            <RowList
              density="data"
              rows={[
                row('query', labels('cli_search.args.query'), query),
                ...(path === undefined
                  ? []
                  : [
                      codeRow('path', path, {
                        path: labels('cli_search.args.path'),
                      }),
                    ]),
              ]}
            />
            {result}
          </>
        ),
      };
    }
    case 'cli_web': {
      const { query, url } = call.args;
      const about = query ?? url;
      return {
        subject: about === undefined ? null : plain(about),
        details: (
          <>
            <RowList
              density="data"
              rows={[
                ...(query === undefined
                  ? []
                  : [row('query', labels('cli_web.args.query'), query)]),
                ...(url === undefined
                  ? []
                  : [row('url', labels('cli_web.args.url'), url)]),
              ]}
            />
            {result}
          </>
        ),
      };
    }
    case 'cli_edit': {
      const [first] = edited;
      const compared = edited.flatMap(({ diff }) => diff ?? []);
      return {
        subject:
          first === undefined
            ? null
            : code(
                edited.length === 1
                  ? first.path
                  : t('cli.moreFiles', {
                      path: first.path,
                      count: edited.length - 1,
                    }),
              ),
        changes:
          compared.length === 0
            ? null
            : {
                added: compared.reduce((sum, { added }) => sum + added, 0),
                removed: compared.reduce(
                  (sum, { removed }) => sum + removed,
                  0,
                ),
              },
        details: (
          <EditDiffs files={edited} className="max-h-80 overflow-auto" />
        ),
      };
    }
    case 'cli_tasks': {
      const { items } = call.args;
      return {
        subject: plain(
          t('cli.tasks', {
            done: items.filter(({ status }) => status === 'done').length,
            total: items.length,
          }),
        ),
        details: (
          <PlanCompact
            maxVisibleTodos={items.length}
            todos={items.map(({ text, status }, index) => ({
              id: String(index),
              label: text,
              status: TASK_STATUS[status],
            }))}
          />
        ),
      };
    }
    case 'cli_mcp': {
      const { server, tool, args } = call.args;
      return {
        subject: code(`${tool} · ${server}`),
        details: (
          <>
            <ValueRows
              label={t('arguments')}
              rows={flatRows(parsedResult(args))}
              raw={args}
              disclosure
              density="data"
            />
            {result}
          </>
        ),
      };
    }
    case 'cli_plan':
      return {
        subject: plain(firstLine(call.args.text)),
        details: <DocumentMarkdown text={call.args.text} />,
      };
    case 'cli_question': {
      const { questions, secret } = call.args;
      return {
        subject: plain(titleOf(questions.steps[0])),
        note: secret === true && <ReasonParagraph content={t('cli.secret')} />,
        details: <QuestionText form={questions} />,
      };
    }
    case 'cli_agent':
      return {
        subject: plain(firstLine(call.args.task)),
        details: (
          <>
            <RowList
              density="data"
              rows={[
                row('task', labels('cli_agent.args.task'), call.args.task),
              ]}
            />
            <AgentSteps steps={cliStepsOf({ artifact })} />
            {context.result !== null && (
              <DocumentMarkdown text={context.result} />
            )}
          </>
        ),
      };
    case 'cli_notice':
      return noticeView(call.args, context);
    case 'cli_other':
      return {
        title: t('cli.event', { cli }),
        subject: plain(call.args.title),
        details: (
          <ValueRows
            label={call.args.title}
            rows={null}
            raw={call.args.data}
            disclosure={false}
            density="data"
          />
        ),
      };
  }
}

const TASK_STATUS = {
  pending: 'pending',
  running: 'in_progress',
  done: 'completed',
} as const;

type Step = Form['steps'][number];

const titleOf = (step: Step): string =>
  step.kind === 'choice' ? step.question : step.title;

/** A question whole: each step, and the answers it offered. */
function QuestionText({ form }: { form: Form }) {
  return (
    <ul className="flex flex-col gap-1">
      {form.steps.map((step) => (
        <li key={step.id} className="text-ui break-words">
          {titleOf(step)}
          {step.kind === 'choice' && step.options.length > 0 && (
            <p className="text-muted-foreground text-caption">
              {step.options.map(({ label }) => label).join(' · ')}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** What a call returned, as it came, also when it failed. */
function CallResult({ t, result, artifact }: RowContext) {
  if (result === null) return null;
  return (
    <>
      {field(artifact, 'cut') === true && <CutLine />}
      <ValueRows
        label={t('result')}
        rows={flatRows(parsedResult(result))}
        raw={result}
        disclosure={false}
        density="data"
      />
    </>
  );
}

/** What the program itself tells of its work: why it was refused, or what the user has to do. */
function noticeView(
  notice: Notice,
  { t, cli, executor }: RowContext,
): Partial<CallView> & Pick<CallView, 'details'> {
  const rows = (fields: Partial<Record<NoticeField, string>>): ReactNode => (
    <RowList
      density="data"
      rows={NOTICE_FIELDS.flatMap((key): ValueRow[] => {
        const text = fields[key];
        return text === undefined
          ? []
          : [
              {
                key,
                label: t(`cli.field.${key}`),
                value: { kind: 'text', text },
              },
            ];
      })}
    />
  );
  switch (notice.kind) {
    case 'form':
      return {
        title: t('cli.form', { server: notice.server }),
        note: <ReasonParagraph content={t('cli.formDeclined', { cli })} />,
        details: rows({ message: notice.message }),
      };
    case 'mcp_sign_in':
      return {
        title: t('cli.notice.mcp_sign_in'),
        subject: plain(notice.server),
        outcomeText: t('cli.signInNeeded'),
        look: 'auth_required',
        note: (
          <>
            <ReasonParagraph
              content={t('cli.signIn', { server: notice.server })}
            />
            {executor !== null && (
              <TerminalCommand
                text={CLI_COMMANDS[executor].mcpSignIn(notice.server)}
              />
            )}
          </>
        ),
        details: rows({ server: notice.server }),
      };
    case 'model_replaced': {
      const { selected, actual } = notice;
      return {
        title: t('cli.notice.model_replaced'),
        subject: plain(actual),
        note: (
          <ReasonParagraph content={t('cli.replaced', { selected, actual })} />
        ),
        details: rows({ selected, actual }),
      };
    }
    case 'unknown_request':
      return {
        title: t('cli.request', { cli }),
        subject: plain(notice.title),
        note: <ReasonParagraph content={t('cli.requestDeclined', { cli })} />,
        details: rows({ title: notice.title }),
      };
  }
}

const NOTICE_FIELDS = [
  'server',
  'message',
  'selected',
  'actual',
  'title',
] as const;
type NoticeField = (typeof NOTICE_FIELDS)[number];

/** A command for the user's own terminal, with its copy button. */
function TerminalCommand({ text }: { text: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1 ps-7 pe-2 pb-0.5 [&_button]:size-7 [&_button]:p-0 [&_svg]:size-4 touch:[&_button]:size-9">
      <code className="text-foreground min-w-0 font-mono text-mono break-words">
        {text}
      </code>
      <CopyTextButton getText={() => text} />
    </div>
  );
}

/** What a sub-agent of the CLI did, in order: its reasoning, texts and calls, inside the row of the call that started it. */
function AgentSteps({ steps }: { steps: readonly FeedPart[] }) {
  const t = useTranslations('chat.tool.cli');
  if (steps.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t('steps')}
      className="guide-line flex min-w-0 flex-col gap-1"
    >
      {steps.map((step, index) => (
        <AgentStep key={index} step={step} />
      ))}
    </div>
  );
}

function AgentStep({ step }: { step: FeedPart }) {
  switch (step.type) {
    case 'tool-call': {
      const call = cliCallOf(step);
      return call === null ? (
        <ToolBlock {...blockProps(step)} />
      ) : (
        <CliBlock call={call} block={blockProps(step)} />
      );
    }
    case 'text':
      return <DocumentMarkdown text={step.text} />;
    case 'reasoning':
      return (
        <ReasoningRoot streaming={false}>
          <ReasoningBody streaming={false}>
            <DocumentMarkdown text={step.text} />
          </ReasoningBody>
        </ReasoningRoot>
      );
    default:
      return null;
  }
}
