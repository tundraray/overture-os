'use client';

import type {
  ToolCallMessagePartComponent,
  ToolCallMessagePartProps,
} from '@assistant-ui/react';
import { memo } from 'react';

import { isRecordTool } from '@overture-os/client';
import type { ChatRecordTool } from '@overture-os/contracts';

import { ToolBlock, type ToolBlockProps } from './tool-block';
import { useRecordToolTitle } from './tool-call-reason';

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

/** A procedure's row: the block reads the operations from the call itself. */
export function ProcedureRow({ call }: { call: ToolCallMessagePartProps }) {
  return <ToolBlock {...blockProps(call)} />;
}

export const ToolFallback = memo(ToolFallbackImpl);
ToolFallback.displayName = 'ToolFallback';
