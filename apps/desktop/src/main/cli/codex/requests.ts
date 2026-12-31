import { randomUUID } from 'node:crypto';

import type { CliCallOutcome, CliPermission } from '@overture-os/contracts';

import type { CallBody, CliReply, CliTurnRun } from '../adapter';
import { shown, shownPath } from '../event-text';
import { answersOf, formOf } from '../question-form';

import { plainCommand } from './calls';
import type { Connection } from './connection';
import {
  ProgramRequestSchema,
  type Access,
  type ProgramRequest,
  type RequestId,
  type RequestParams,
} from './protocol';
import type { Translator } from './translator';

type Permission = Omit<CliPermission, 'subagentTask'>;
type Place = { threadId: string; itemId: string };

const isAllowed = ({ kind }: CliReply): boolean =>
  kind === 'allow' || kind === 'allow_session';

/** How the row of a permission closes: without a reply the request was withdrawn. */
function outcomeOf(given: CliReply | undefined): CliCallOutcome {
  if (!given) return 'interrupted';

  return isAllowed(given) ? 'success' : 'refused';
}

/** What access is asked for, one line per path or place. */
function accessLines(
  { read, write, entries }: NonNullable<Access['fileSystem']>,
  folder: string,
): string {
  const lines = entries?.map(({ access, path }) => {
    if (path.type === 'path') {
      return `${access}: ${shownPath(folder, path.path)}`;
    }

    return path.type === 'glob_pattern'
      ? `${access}: ${path.pattern}`
      : `${access}: ${Object.values(path.value).filter(Boolean).join(' ')}`;
  }) ?? [
    ...(read ?? []).map((path) => `read: ${shownPath(folder, path)}`),
    ...(write ?? []).map((path) => `write: ${shownPath(folder, path)}`),
  ];

  return lines.join('\n');
}

/** The reason in the program's words, and whatever else a consent would open. */
const reasonOf = (...parts: (string | null | undefined)[]) => {
  const reason = parts.filter(Boolean).join('\n');
  return reason === '' ? {} : { reason };
};

/** Answers the program's requests with the decisions of the user; one it cannot carry is declined with a line. */
export function openRequests({
  run: { folder, ask, logger },
  program,
  translator,
}: {
  run: Pick<CliTurnRun, 'folder' | 'ask' | 'logger'>;
  program: Pick<Connection, 'respond' | 'refuse'>;
  translator: Translator;
}) {
  const waiting = new Map<RequestId, AbortController>();
  /** The calls that have had their card: the next request about the same call gets a row of its own. */
  const asked = new Set<string>();
  /** The paths of the edits that have started: a request about an edit does not name them. */
  const edited = new Map<string, string>();

  /** `undefined` — the program no longer waits, or the turn is over. */
  async function reply(
    id: RequestId,
    request: Parameters<typeof ask>[0],
    withdrawn: AbortSignal,
  ): Promise<CliReply | undefined> {
    try {
      const given = await ask(request, withdrawn);

      logger.info('codex request answered', {
        id,
        callId: request.callId,
        answer: given.kind,
      });

      return given;
    } catch {
      // The log of the turn tells which of the two it was.
      return undefined;
    }
  }

  /** Asks about a call, whose row stands in the history before the card. */
  async function askPermission(
    id: RequestId,
    { threadId, itemId }: Place,
    permission: Permission,
    withdrawn: AbortSignal,
    row: CallBody,
  ): Promise<CliReply | undefined> {
    const isOwn = asked.has(itemId);
    const callId = isOwn ? randomUUID() : itemId;
    asked.add(callId);
    translator.openCall(threadId, callId, row);
    const subagentTask = translator.task(threadId);

    const given = await reply(
      id,
      {
        kind: 'permission',
        callId,
        ...permission,
        target: shown(permission.target),
        ...(subagentTask !== undefined && { subagentTask }),
      },
      withdrawn,
    );

    // The program itself closes only the rows of its own items.
    if (isOwn) {
      translator.closeCall(callId, outcomeOf(given));
    }

    return given;
  }

  const decisionOf = ({ kind }: CliReply) => {
    if (kind === 'allow') return { decision: 'accept' };

    return {
      decision: kind === 'allow_session' ? 'acceptForSession' : 'decline',
    };
  };

  async function onCommand(
    id: RequestId,
    params: RequestParams<'item/commandExecution/requestApproval'>,
    withdrawn: AbortSignal,
  ): Promise<object | undefined> {
    const { networkApprovalContext, additionalPermissions } = params;
    const command = plainCommand(params.command ?? '');
    const files = additionalPermissions?.fileSystem;

    const opened = [
      files && accessLines(files, folder),
      additionalPermissions?.network?.enabled ? 'network' : null,
    ];

    const session =
      params.availableDecisions?.includes('acceptForSession') ?? false;

    const given = await askPermission(
      id,
      params,
      networkApprovalContext
        ? {
            subject: 'network',
            target: networkApprovalContext.host,
            session,
            ...reasonOf(params.reason, command, ...opened),
          }
        : {
            subject: 'command',
            target: command,
            session,
            ...reasonOf(params.reason, ...opened),
          },
      withdrawn,
      { name: 'cli_command', args: { command: shown(command) } },
    );

    return given && decisionOf(given);
  }

  async function onEdit(
    id: RequestId,
    params: RequestParams<'item/fileChange/requestApproval'>,
    withdrawn: AbortSignal,
  ): Promise<object | undefined> {
    const { itemId, reason, grantRoot } = params;

    const given = await askPermission(
      id,
      params,
      {
        subject: 'edit',
        target: edited.get(itemId) ?? '',
        session: true,
        ...reasonOf(reason, grantRoot && `write: ${grantRoot}`),
      },
      withdrawn,
      { name: 'cli_edit', args: { files: [] } },
    );

    return given && decisionOf(given);
  }

  async function onAccess(
    id: RequestId,
    params: RequestParams<'item/permissions/requestApproval'>,
    withdrawn: AbortSignal,
  ): Promise<object | undefined> {
    const { threadId, itemId, reason, permissions } = params;
    const { fileSystem, network } = permissions;

    const target = [
      fileSystem && accessLines(fileSystem, folder),
      network?.enabled ? 'network' : null,
    ]
      .filter(Boolean)
      .join('\n');

    // No item stands behind this request, so its card has a row of its own.
    asked.add(itemId);

    const given = await askPermission(
      id,
      { threadId, itemId },
      {
        subject: fileSystem ? 'outside' : 'network',
        target,
        session: true,
        ...reasonOf(reason),
      },
      withdrawn,
      {
        name: 'cli_other',
        args: { title: 'request_permissions', data: target },
      },
    );

    return (
      given && {
        permissions: isAllowed(given) ? permissions : {},
        scope: given.kind === 'allow_session' ? 'session' : 'turn',
      }
    );
  }

  async function onQuestions(
    id: RequestId,
    {
      threadId,
      itemId,
      isBlocking,
      questions,
    }: RequestParams<'item/tool/requestUserInput'>,
    withdrawn: AbortSignal,
  ): Promise<object | undefined> {
    const asking = questions.map(({ options, ...question }) => ({
      ...question,
      options: options ?? [],
    }));

    const form = formOf(asking);
    const none = { answers: {} };
    if (!form) {
      translator.notice(
        threadId,
        { kind: 'unknown_request', title: 'requestUserInput' },
        'refused',
      );

      return none;
    }

    translator.openCall(threadId, itemId, {
      name: 'cli_question',
      args: {
        questions: form,
        waits: isBlocking,
      },
    });

    if (!isBlocking) {
      translator.closeCall(itemId, 'success');
      return none;
    }

    const given = await reply(
      id,
      { kind: 'question', callId: itemId, questions: form },
      withdrawn,
    );

    if (!given) {
      translator.closeCall(itemId, 'interrupted');
      return undefined;
    }
    if (given.kind !== 'form') {
      translator.closeCall(itemId, 'refused');
      return none;
    }

    translator.closeCall(itemId, 'success');
    const answers = answersOf(asking, given.answers);
    return {
      answers: Object.fromEntries(
        questions.map((question, index) => [
          question.id,
          { answers: answers[index] },
        ]),
      ),
    };
  }

  /** The answer to the program; `undefined` — it no longer waits for one. */
  function answerTo(
    id: RequestId,
    { method, params }: ProgramRequest,
    withdrawn: AbortSignal,
  ): Promise<object | undefined> | object {
    switch (method) {
      case 'item/commandExecution/requestApproval':
        return onCommand(id, params, withdrawn);
      case 'item/fileChange/requestApproval':
        return onEdit(id, params, withdrawn);
      case 'item/permissions/requestApproval':
        return onAccess(id, params, withdrawn);
      case 'item/tool/requestUserInput':
        return onQuestions(id, params, withdrawn);
      case 'mcpServer/elicitation/request': {
        const { threadId, serverName, message, title } = params;

        translator.notice(
          threadId,
          {
            kind: 'form',
            server: serverName,
            message: shown(message ?? title ?? ''),
          },
          'refused',
        );

        return { action: 'decline', content: null, _meta: null };
      }
    }
  }

  return {
    /** Remembers what an edit changes, for the card about it. */
    noteEdit: (itemId: string, paths: readonly string[]): void => {
      edited.set(
        itemId,
        paths.map((path) => shownPath(folder, path)).join('\n'),
      );
    },
    async take(id: RequestId, method: string, params: unknown): Promise<void> {
      logger.info('codex request', { id, method });
      const request = ProgramRequestSchema.safeParse({ method, params }).data;
      if (!request) {
        const { threadId = '' } = (params ?? {}) as { threadId?: string };

        translator.notice(
          threadId,
          { kind: 'unknown_request', title: method },
          'refused',
        );

        program.refuse(id);
        return;
      }

      const withdrawn = new AbortController();
      waiting.set(id, withdrawn);
      const answer = await answerTo(id, request, withdrawn.signal);
      waiting.delete(id);
      if (answer && !withdrawn.signal.aborted) program.respond(id, answer);
    },
    /** The program has its answer, or needs none any more. */
    resolved: (id: RequestId): void => waiting.get(id)?.abort(),
  };
}
