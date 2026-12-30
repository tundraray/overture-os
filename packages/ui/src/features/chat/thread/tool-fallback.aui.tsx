'use client';

import { memo, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  useAuiState,
  type ToolCallMessagePartComponent,
  type ToolCallMessagePartProps,
} from '@assistant-ui/react';
import {
  ACCOUNT_PATH,
  type ChatRecordTool,
  type ProcedureCallView,
} from '@overture-os/contracts';
import { cliStepsOf, isRecordTool } from '@overture-os/client';
import {
  ToolProgressRow,
  type ToolBlockProps,
} from '../../../tool-progress-row';
import { SEARCH_MARK_CLASS } from '../../../search-result';
import { AppLink } from '../../../app-platform';
import { ProcedureProgress } from './procedure-progress';
import { toolSourceOf } from '../content/source-link';
import { CallFile } from './call-file';
import { useCallMarkProps, useOpenOnMark } from '../feed/search-target';
import {
  LIBRARY_TOOLS,
  useWarnUnknownToolValue,
  useKnownConnections,
} from './tool-call-outcome';
import {
  LibraryRefusalLine,
  SavedRecordActions,
  useRecordToolTitle,
} from './tool-call-reason';

/** A record tool's block: the library list is read only here, so other blocks never subscribe to it. */
function RecordToolBlock(props: ToolBlockProps & { toolName: ChatRecordTool }) {
  const title = useRecordToolTitle(props.toolName, props.args, props.artifact);
  return <ToolBlock {...props} title={title} />;
}

const ToolFallbackImpl: ToolCallMessagePartComponent = (call) => {
  const props = blockProps(call);
  return isRecordTool(call.toolName) ? (
    <RecordToolBlock {...props} toolName={call.toolName} />
  ) : (
    <ToolBlock {...props} />
  );
};

/** The block's props from a call's part. */
export function blockProps({
  toolCallId,
  toolName,
  args,
  argsText,
  result,
  artifact,
  approval,
}: Pick<
  ToolCallMessagePartProps,
  | 'toolCallId'
  | 'toolName'
  | 'args'
  | 'argsText'
  | 'result'
  | 'artifact'
  | 'approval'
>): ToolBlockProps {
  return {
    callId: toolCallId,
    toolName,
    args,
    argsText,
    result,
    artifact,
    approval,
  };
}

/** A procedure displays the status of each operation in its call details. */
export function ProcedureRow({
  data,
  call,
}: {
  data: ProcedureCallView;
  call: ToolCallMessagePartProps;
}) {
  return <ToolBlock {...blockProps(call)} procedure={data} />;
}

export function ToolBlock(props: ToolBlockProps) {
  const { callId, toolName, args, artifact, procedure } = props;
  const [open, setOpen] = useOpenOnMark(
    (mark) =>
      mark.callId === callId ||
      procedure?.operations.some(
        (op) => 'callId' in op && op.callId === mark.callId,
      ) === true ||
      cliStepsOf(props).some(
        (step) => step.type === 'tool-call' && step.toolCallId === mark.callId,
      ),
  );
  const markProps = useCallMarkProps(callId);
  // The call's sources are the `source` parts right after it in its turn's message (chat-aui-model KD-6); the row
  // subscribes to those parts only, so another call's progress does not re-render it.
  const sourceParts = useAuiState(
    useShallow((s) =>
      s.message.parts.filter((part) => Reflect.get(part, 'callId') === callId),
    ),
  );
  const sources = useMemo(
    () => sourceParts.flatMap((part) => toolSourceOf(part) ?? []),
    [sourceParts],
  );
  const connections = useKnownConnections();
  const createdAt = useAuiState((s) => s.message.createdAt.toISOString());
  return (
    <ToolProgressRow
      {...props}
      createdAt={createdAt}
      connections={connections}
      root={{
        ...markProps,
        open,
        onOpenChange: setOpen,
        className: SEARCH_MARK_CLASS,
      }}
      sources={sources}
      renderFile={(file) => <CallFile file={file} size="small" />}
      renderProcedure={(data) => <ProcedureProgress procedure={data} />}
      renderSavedRecord={(record) => <SavedRecordActions record={record} />}
      libraryRefusal={
        LIBRARY_TOOLS.has(toolName) ? (
          <LibraryRefusalLine
            toolName={toolName}
            args={args}
            artifact={artifact}
          />
        ) : null
      }
      renderAccountLink={(children) => (
        <AppLink
          href={ACCOUNT_PATH}
          className="text-foreground underline underline-offset-2"
        >
          {children}
        </AppLink>
      )}
      warn={useWarnUnknownToolValue()}
    />
  );
}

export const ToolFallback = memo(ToolFallbackImpl);
ToolFallback.displayName = 'ToolFallback';
