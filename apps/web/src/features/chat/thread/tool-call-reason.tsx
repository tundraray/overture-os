'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ACCOUNT_PATH,
  CONNECT_SERVER_TOOL,
  IdSchema,
  LIST_RECORDS_TOOL,
  RunInterruptionSchema,
  type ChatRecordTool,
  type ChipRecord,
} from '@overture-os/contracts';
import {
  useCardThread,
  useRecordNamed,
} from '@/features/chat/cards/launch-context';
import { useLiveRecord } from '@/features/library/record-label';
import { canUseInChat } from '@/features/library/record-rules';
import { useInChat } from '@/features/library/use-in-chat';
import { Button } from '@/components/ui/button';
import { ShellLink } from '@/components/shell-link';
import { RECORD_CHANGE_TOOLS } from '@/features/chat/feed/to-feed';
import type {
  AgentsTranslator,
  ChatTranslator,
  ErrorsTranslator,
} from '@/i18n/catalog';
import {
  describeRefusal,
  type RefusalText,
} from '@/features/library/library-errors';
import { recordPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import {
  type CallOutcome,
  type ReasonLine,
  field,
  libraryCallOf,
  refusalOf,
  refusalReasonOf,
  refusedModel,
  textField,
} from './tool-call-outcome';

export function ReasonParagraph({ content }: ReasonLine) {
  return (
    <p
      data-slot="tool-fallback-reason"
      className="text-muted-foreground ps-7 pe-2 pb-0.5 text-caption"
    >
      {content}
    </p>
  );
}

const LINK_CLASS = 'text-foreground underline underline-offset-2';

/**
 * The refusal line of a library call: the MC-16 / MC-17 text with "Open" to the page of the record its name
 * starts, found in the library list, which also says whose it is. A refusal without a library text
 * (`model_not_connected`, `invalid_arguments`) and a call no record answers — a temporary agent — keep the
 * general line.
 */
export function LibraryRefusalLine({
  toolName,
  args,
  artifact,
}: {
  toolName: string;
  args: unknown;
  artifact: unknown;
}) {
  const t = useTranslations('errors');
  const call = libraryCallOf(toolName, args);
  const live = useRecordNamed(call.kind, call.name);
  const refusal: RefusalText | null =
    live == null
      ? null
      : describeRefusal(t, refusalReasonOf(artifact), {
          tool: toolName,
          kind: call.kind,
          model: refusedModel(artifact),
          recordId: live.id,
          own: live.mine,
        });
  if (refusal === null) return <ReasonParagraph {...refusalOf(t, artifact)} />;
  const { action } = refusal;
  return (
    <ReasonParagraph
      content={
        <>
          {refusal.text}
          {action !== null ? (
            <>
              {' '}
              <ShellLink
                href={recordPath(action.recordId)}
                className={LINK_CLASS}
              >
                {action.label}
              </ShellLink>
            </>
          ) : null}
        </>
      }
    />
  );
}

/**
 * MC-23: a record tool's block names its record — "Read “{name}”", "Create “{name}”" — by the name the feed
 * knows, else by the live library list; a record known by neither reads by the catalogue's title.
 */
export function useRecordToolTitle(
  toolName: ChatRecordTool,
  args: unknown,
  artifact: unknown,
): string | null {
  const t = useTranslations('agents.recordTool');
  const recordId = IdSchema.safeParse(
    typeof args === 'object' && args !== null
      ? Reflect.get(args, 'recordId')
      : undefined,
  );
  const live = useLiveRecord(recordId.success ? recordId.data : null);
  if (toolName === LIST_RECORDS_TOOL) return t(LIST_RECORDS_TOOL);
  const name = textField(artifact, 'recordName') ?? live?.name ?? null;
  return name === null ? null : t(toolName, { name });
}

/**
 * tool-call.md, «Запись библиотеки»: a record an approved card created or changed — "Use in chat" puts it as a chip into
 * this conversation's field when the chat can start it, "Open" goes to its page (feed-widgets KD-5, AC-05.4).
 */
export function SavedRecordActions({ record }: { record: ChipRecord }) {
  const tLibrary = useTranslations('library');
  const inChat = useInChat();
  const thread = useCardThread();
  const live = useLiveRecord(record.id);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {live != null && canUseInChat(live) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => inChat({ record }, thread)}
        >
          {tLibrary('row.useInChat')}
        </Button>
      )}
      <ShellLink
        href={recordPath(record.id)}
        className={cn(LINK_CLASS, 'rounded-sm text-ui')}
      >
        {tLibrary('open')}
      </ShellLink>
    </div>
  );
}

/**
 * The line under the header stays visible when collapsed. A library call's refusal is `LibraryRefusalLine`.
 * A record tool that changes a record reads its refusal as "Not saved:" and the platform's text as is (KD-4),
 * except an `unattended` one.
 */
export function reasonLine(
  t: ErrorsTranslator,
  tChat: ChatTranslator,
  tAgents: AgentsTranslator,
  {
    outcome,
    artifact,
    server,
    toolName,
    result,
    tokenServer,
  }: {
    outcome: CallOutcome;
    artifact: unknown;
    server: string | null;
    toolName: string;
    result: unknown;
    /** The call's MCP server works with personal tokens: a rejected token reads MC-45 instead of MC-10. */
    tokenServer: boolean;
  },
): ReasonLine | null {
  // An unrecognized value can also display as "unknown". Only a reported outcome can mean a change went through.
  if (
    outcome === 'unknown' &&
    server !== null &&
    field(artifact, 'outcome') === 'unknown'
  ) {
    return { content: tChat('tool.unknownAction') };
  }
  // CC-03: a `connect_server` refusal names who could not answer, or the server the user has no access to.
  if (outcome === 'refused' && toolName === CONNECT_SERVER_TOOL) {
    const reason = refusalReasonOf(artifact);
    if (reason === 'unattended')
      return { content: tChat('tool.connectUnattended') };
    if (reason === 'no_access')
      return { content: tChat('tool.connectNoAccess') };
  }
  // A schedule's run had no one to confirm the change: MC-2 for a record tool too, nothing was attempted (IM-03).
  if (outcome === 'refused' && refusalReasonOf(artifact) === 'unattended') {
    return refusalOf(t, artifact);
  }
  if (
    outcome === 'refused' &&
    RECORD_CHANGE_TOOLS.has(toolName) &&
    typeof result === 'string' &&
    result !== ''
  ) {
    return { content: tAgents('recordCard.notSaved', { reason: result }) };
  }
  if (outcome === 'refused') return refusalOf(t, artifact);
  if (outcome === 'interrupted') {
    const interruption = RunInterruptionSchema.safeParse(
      field(artifact, 'interruption'),
    ).data;
    return interruption === undefined
      ? null
      : { content: tChat(`tool.interruption.${interruption}`) };
  }
  if (outcome === 'auth_required') {
    return {
      content: tChat.rich(
        tokenServer ? 'tool.tokenRejected' : 'tool.authRequired',
        {
          server: server ?? toolName,
          link: (chunks) => (
            <Link href={ACCOUNT_PATH} className={LINK_CLASS}>
              {chunks}
            </Link>
          ),
        },
      ),
    };
  }
  return null;
}

/** A result that is JSON text reads as its value; any other result stays as it is. */
export function parsedResult(result: unknown): unknown {
  if (typeof result !== 'string') return result;
  try {
    const value: unknown = JSON.parse(result);
    return value;
  } catch {
    return result;
  }
}
