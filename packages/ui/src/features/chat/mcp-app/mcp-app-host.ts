'use client';

import type { McpAppHostContext } from '@assistant-ui/react';
import { useMemo, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { apiRequest } from '@overture-os/client';
import {
  McpAppResourceListSchema,
  McpAppResourceSchema,
  McpAppToolResultSchema,
} from '@overture-os/contracts';

import { subscribeThemeChange } from '../../../theme-change';

/** The route every request of a widget in the agent's conversation goes to (chat-forms, «Операции»). */
export const mcpAppsPath = (agentId: string): string =>
  `/api/agents/${encodeURIComponent(agentId)}/mcp-apps`;

/** Any answer of the `mcp-apps` route: the widget's resource, a tool's result or the empty resource list. */
const McpAppAnswerSchema = z.union([
  McpAppResourceSchema,
  McpAppToolResultSchema,
  McpAppResourceListSchema,
]);

/** The JSON the host sends: its requests carry it as text. */
export const jsonBodyOf = (init?: RequestInit): unknown =>
  typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;

/**
 * `fetch` of `McpAppsRemoteHost`: its `{method, params}` POST goes through the web's one API client, so a refusal
 * reaches the frame as an `ApiRequestError` with the route's code and reason.
 */
export async function fetchThroughApi(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const answer = await apiRequest({
    path: input instanceof Request ? input.url : String(input),
    method: 'POST',
    body: jsonBodyOf(init),
    schema: McpAppAnswerSchema,
  });

  return Response.json(answer);
}

/**
 * The theme values the widget's page gets (mcp-app-frame.md, «Что страница получает от темы»), under the MCP Apps
 * host style names, read from `<html>` in this order.
 */
const THEME_VALUES = [
  ['--color-background-primary', '--card'],
  ['--color-text-primary', '--foreground'],
  ['--color-text-secondary', '--muted-foreground'],
  ['--color-border-primary', '--border'],
  ['--color-ring-primary', '--primary'],
  ['--border-radius-md', '--radius-md'],
  ['--font-sans', '--font-sans'],
] as const;

/** The mode and the theme values as one string: a snapshot that changes only when a value does. */
function readThemeSnapshot(): string {
  const style = getComputedStyle(document.documentElement);
  return [
    style.colorScheme.includes('dark') ? 'dark' : 'light',
    ...THEME_VALUES.map(([, token]) => style.getPropertyValue(token).trim()),
  ].join('\n');
}

const serverSnapshot = (): string => '';

/** The host context of a widget: the mode and the theme values, pushed again on every change of theme or mode. */
export function useMcpAppHostContext(): McpAppHostContext | undefined {
  const snapshot = useSyncExternalStore(
    subscribeThemeChange,
    readThemeSnapshot,
    serverSnapshot,
  );

  return useMemo(() => {
    if (snapshot === '') return undefined;

    const [mode, ...values] = snapshot.split('\n');
    return {
      theme: mode === 'dark' ? 'dark' : 'light',
      displayMode: 'inline',
      availableDisplayModes: ['inline'],
      styles: {
        variables: Object.fromEntries(
          THEME_VALUES.map(([name], index) => [name, values[index] ?? '']),
        ),
      },
    };
  }, [snapshot]);
}
