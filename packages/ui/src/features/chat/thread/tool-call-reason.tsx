'use client';

import { useTranslations } from 'use-intl';

import { canUseInChat, recordPath } from '@overture-os/client';
import {
  IdSchema,
  LIST_RECORDS_TOOL,
  type ChatRecordTool,
  type ChipRecord,
} from '@overture-os/contracts';

import { Button } from '../../../button';
import { useIsAssistant } from '../../../lib/shell/use-assistant';
import { ShellLink } from '../../../shell-link';
import { textField } from '../../../tool-outcome';
import {
  ReasonParagraph,
  refusalOf,
  refusalReasonOf,
  refusedModel,
} from '../../../tool-reason';
import { cn } from '../../../utils';
import {
  describeRefusal,
  type RefusalText,
} from '../../library/library-errors';
import { useLiveRecord } from '../../library/record-label';
import { useInChat } from '../../library/use-in-chat';
import { useCardThread, useRecordNamed } from '../cards/launch-context';

import { libraryCallOf } from './tool-call-outcome';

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
          {action === null ? null : (
            <>
              {' '}
              <ShellLink
                href={recordPath(action.recordId)}
                className={LINK_CLASS}
              >
                {action.label}
              </ShellLink>
            </>
          )}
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
  const inAssistant = useIsAssistant(thread);
  const live = useLiveRecord(record.id);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {live != null && canUseInChat(live) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            // The assistant takes no skills: a skill goes to a new conversation.
            record.kind === 'skill' && inAssistant
              ? inChat({ record })
              : inChat({ record }, thread)
          }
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
