'use client';

import { useAuiState } from '@assistant-ui/react';
import { useCallback } from 'react';
import { useFormatter } from 'use-intl';
import { useStore } from 'zustand';

import {
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  type McpConnection,
  type RecordKind,
} from '@overture-os/contracts';

import { useLogger } from '../../../app-platform';
import { useShellServices } from '../../../lib/shell/shell-services';
import { callTime } from '../../../tool-outcome';

/** Values outside the built contract, each warned about once per page. */
const warnedValues = new Set<string>();

export type WarnUnknownToolValue = (field: string, value: unknown) => void;

export function useWarnUnknownToolValue(): WarnUnknownToolValue {
  const logger = useLogger();
  return useCallback(
    (field, value) => {
      const key = `${field}:${String(value)}`;
      if (warnedValues.has(key)) return;
      warnedValues.add(key);
      logger.warn('[web-feed] tool call carries a value outside the contract', {
        field,
        value: String(value),
      });
    },
    [logger],
  );
}

/** A call row's time (tool-call.md, part 6): its start, else its end, else its message's; `at` is the ISO moment. */
export function useCallTime(artifact: unknown): { at: string; time: string } {
  const messageCreatedAt = useAuiState((s) => s.message.createdAt);
  const format = useFormatter();
  return callTime(artifact, messageCreatedAt.toISOString(), format);
}

/** The connections the shell last read (the menu reads them): the feed reads no list of its own (personal-token C3 web). */
export function useKnownConnections(): readonly McpConnection[] {
  const { mcpConnections } = useShellServices();
  return useStore(mcpConnections, (state) => state.rows);
}

/** The library's start tools: their refusals name the record (MC-16, MC-17; DC-02, RN-06). */
export const LIBRARY_TOOLS = new Set<string>([
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
]);

/**
 * The name a start call gives and the kind it starts (data-model design-agents.md, KD-5): `agent` of
 * `start_agent`, `deepAgent` of `start_deep_agent`; an empty name when the argument is not a string.
 */
export function libraryCallOf(
  toolName: string,
  args: unknown,
): { name: string; kind: RecordKind } {
  const arg = (key: string): string => {
    const value: unknown =
      typeof args === 'object' && args !== null
        ? Reflect.get(args, key)
        : undefined;
    return typeof value === 'string' ? value : '';
  };
  return toolName === START_AGENT_TOOL
    ? { name: arg('agent'), kind: 'agent' }
    : { name: arg('deepAgent'), kind: 'deep_agent' };
}
