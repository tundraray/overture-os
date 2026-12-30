import { existsSync } from 'node:fs';
import {
  FormSchema,
  type CliCall,
  type Form,
  type FormAnswers,
} from '@overture-os/contracts';
import { z } from 'zod';
import { lastPart, shownPath } from '../event-text';

type CallBody = CliCall extends infer Call
  ? Call extends CliCall
    ? Omit<Call, 'callId'>
    : never
  : never;
type Task = Extract<CliCall, { name: 'cli_tasks' }>['args']['items'][number];

/** A text for the history: zero characters are taken by no database. */
export const textPart = (text: string) => lastPart(text.replaceAll('\0', ''));
const shown = (text: string): string => textPart(text).text;

/** The MCP server of Overture's own actions, whose calls the server writes into the history itself. */
export const ACTIONS_SERVER = 'overture';

/** The server and the tool in the name of an MCP tool. */
export function mcpToolOf(
  name: string,
): { server: string; tool: string } | undefined {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  return server === undefined || tool === undefined
    ? undefined
    : { server, tool };
}

const path = z.object({ file_path: z.string() });
const command = z.object({
  command: z.string(),
  description: z.string().optional(),
});
const search = z.object({ pattern: z.string(), path: z.string().optional() });

/** The input of each known tool, only the fields a row shows. */
const INPUTS = {
  Bash: command,
  PowerShell: command,
  Monitor: command,
  Read: path,
  Grep: search,
  Glob: search,
  WebSearch: z.object({ query: z.string() }),
  WebFetch: z.object({ url: z.string() }),
  Edit: path.extend({ old_string: z.string(), new_string: z.string() }),
  Write: path.extend({ content: z.string() }),
  NotebookEdit: z.object({ notebook_path: z.string() }),
  TodoWrite: z.object({
    todos: z.array(
      z.object({
        content: z.string(),
        status: z.enum(['pending', 'in_progress', 'completed']),
      }),
    ),
  }),
  ExitPlanMode: z.object({ plan: z.string() }),
  AskUserQuestion: z.object({
    questions: z.array(
      z.object({
        question: z.string(),
        header: z.string(),
        multiSelect: z.boolean().default(false),
        options: z.array(
          z.object({ label: z.string(), description: z.string().optional() }),
        ),
      }),
    ),
  }),
  Agent: z.object({
    prompt: z.string(),
    subagent_type: z.string().optional(),
  }),
} as const;

type Question = z.infer<typeof INPUTS.AskUserQuestion>['questions'][number];

const clipped = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

const questionId = (index: number) => `question-${index + 1}`;
const optionLabel = (label: string) => clipped(label, 80);

/** The question as a form of Overture; `undefined` — a form cannot hold it. */
function formOf(questions: readonly Question[]): Form | undefined {
  return FormSchema.safeParse({
    steps: questions.map(
      ({ question, header, multiSelect, options }, index) => ({
        kind: 'choice',
        id: questionId(index),
        header: clipped(header || question, 16),
        question: clipped(question, 500),
        options: options.map(({ label, description }) => ({
          label: optionLabel(label),
          ...(description && { description: clipped(description, 300) }),
        })),
        multiSelect,
      }),
    ),
  }).data;
}

/** The answers as the program reads them: by the text of the question, the chosen labels in one line. */
export function answersOf(
  input: Record<string, unknown>,
  { values, other }: FormAnswers,
): Record<string, string> {
  const { questions } = INPUTS.AskUserQuestion.parse(input);
  return Object.fromEntries(
    questions.flatMap(({ question, options }, index) => {
      const id = questionId(index);
      const chosen = [values[id] ?? []].flat();
      const answer = [
        ...options.flatMap(({ label }) =>
          chosen.includes(optionLabel(label)) ? [label] : [],
        ),
        ...(other[id] === undefined ? [] : [other[id]]),
      ].join(', ');
      return answer === '' ? [] : [[question, answer]];
    }),
  );
}

const signed = (sign: '-' | '+', text: string): string[] =>
  text === ''
    ? []
    : text
        .replace(/\n$/, '')
        .split('\n')
        .map((line) => sign + line);

function edit(
  file: string,
  change: 'add' | 'update',
  comparison: string,
): CallBody {
  const { text: diff, cut } = textPart(comparison);
  return {
    name: 'cli_edit',
    args: { files: [{ path: file, change, diff, ...(cut && { cut }) }] },
  };
}

/** The program tells only after the write whether the file is new. A path of another computer is not touched. */
const isOldFile = (file: string): boolean =>
  !/^[\\/]{2}/.test(file) && existsSync(file);

const TASK_STATUS = {
  pending: 'pending',
  in_progress: 'running',
  completed: 'done',
} as const;

const TaskCreateSchema = z.object({ subject: z.string() });
const TaskUpdateSchema = z.object({
  taskId: z.string(),
  subject: z.string().optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'deleted']).optional(),
});
const TaskCreatedSchema = z.object({ task: z.object({ id: z.string() }) });

/** The program's task list, which its calls change one task at a time. */
export function openTaskList() {
  /** By the call that creates a task until its result names the task. */
  const tasks = new Map<string, Task>();
  const call = (): CallBody => ({
    name: 'cli_tasks',
    args: { items: [...tasks.values()] },
  });
  return {
    /** The whole list after the call; `undefined` — the call does not change it. */
    change(tool: string, callId: string, input: unknown): CallBody | undefined {
      if (tool === 'TaskCreate') {
        const { data } = TaskCreateSchema.safeParse(input);
        if (!data) return undefined;
        tasks.set(callId, { text: data.subject, status: 'pending' });
        return call();
      }
      if (tool !== 'TaskUpdate') return undefined;
      const { data } = TaskUpdateSchema.safeParse(input);
      if (!data) return undefined;
      const { taskId, subject, status } = data;
      const known = tasks.get(taskId);
      if (status === 'deleted') tasks.delete(taskId);
      else
        tasks.set(taskId, {
          text: subject ?? known?.text ?? `#${taskId}`,
          status: status ? TASK_STATUS[status] : (known?.status ?? 'pending'),
        });
      return call();
    },
    created(callId: string, output: unknown): void {
      const task = tasks.get(callId);
      const { data } = TaskCreatedSchema.safeParse(output);
      if (!task || !data) return;
      tasks.delete(callId);
      tasks.set(data.task.id, task);
    },
  };
}

function known(
  tool: string,
  input: unknown,
  folder: string,
): CallBody | undefined {
  const read = <Name extends keyof typeof INPUTS>(name: Name) =>
    INPUTS[name].safeParse(input).data as
      z.infer<(typeof INPUTS)[Name]> | undefined;
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
    case 'Monitor': {
      const args = read(tool);
      return (
        args && {
          name: 'cli_command',
          args: {
            command: shown(args.command),
            ...(args.description && { reason: args.description }),
          },
        }
      );
    }
    case 'Read': {
      const args = read(tool);
      return (
        args && {
          name: 'cli_read',
          args: { path: shownPath(folder, args.file_path) },
        }
      );
    }
    case 'Grep':
    case 'Glob': {
      const args = read(tool);
      return (
        args && {
          name: 'cli_search',
          args: {
            query: args.pattern,
            ...(args.path && { path: shownPath(folder, args.path) }),
          },
        }
      );
    }
    case 'WebSearch': {
      const args = read(tool);
      return args && { name: 'cli_web', args: { query: args.query } };
    }
    case 'WebFetch': {
      const args = read(tool);
      return args && { name: 'cli_web', args: { url: args.url } };
    }
    case 'Edit': {
      const args = read(tool);
      return (
        args &&
        edit(
          shownPath(folder, args.file_path),
          'update',
          [
            ...signed('-', args.old_string),
            ...signed('+', args.new_string),
          ].join('\n'),
        )
      );
    }
    case 'Write': {
      const args = read(tool);
      if (!args) return undefined;
      const file = shownPath(folder, args.file_path);
      return isOldFile(args.file_path)
        ? edit(file, 'update', signed('+', args.content).join('\n'))
        : edit(file, 'add', args.content);
    }
    case 'NotebookEdit': {
      const args = read(tool);
      return (
        args && {
          name: 'cli_edit',
          args: {
            files: [
              {
                path: shownPath(folder, args.notebook_path),
                change: 'update',
              },
            ],
          },
        }
      );
    }
    case 'TodoWrite': {
      const args = read(tool);
      return (
        args && {
          name: 'cli_tasks',
          args: {
            items: args.todos.map(({ content, status }) => ({
              text: content,
              status: TASK_STATUS[status],
            })),
          },
        }
      );
    }
    case 'ExitPlanMode': {
      const args = read(tool);
      return args && { name: 'cli_plan', args: { text: shown(args.plan) } };
    }
    case 'AskUserQuestion': {
      const questions = formOf(read(tool)?.questions ?? []);
      return (
        questions && {
          name: 'cli_question',
          args: { questions, waits: true },
        }
      );
    }
    case 'Agent': {
      const args = read(tool);
      return (
        args && {
          name: 'cli_agent',
          args: {
            task: shown(args.prompt),
            ...(args.subagent_type && { name: args.subagent_type }),
          },
        }
      );
    }
    default:
      return undefined;
  }
}

/** A call of a tool as a row of the feed; one Overture does not know, or with an unknown input, stays as it came. */
export function callOf(tool: string, input: unknown, folder: string): CallBody {
  const mcp = mcpToolOf(tool);
  if (mcp)
    return {
      name: 'cli_mcp',
      args: { ...mcp, args: shown(JSON.stringify(input)) },
    };
  return (
    known(tool, input, folder) ?? {
      name: 'cli_other',
      args: { title: tool, data: shown(JSON.stringify(input)) },
    }
  );
}
