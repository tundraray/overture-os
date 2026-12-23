import {
  CONNECT_SERVER_TOOL,
  READ_SKILL_TOOL,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
} from '@overture-os/contracts';

import type { StateSection } from '../../session/history-entries';
import type { CatalogueLines } from '../../start/chat-listing';
import { descriptionLine } from '../../start/chat-listing';
import { serverLine } from '../../tools/connect-server';
import { catalogueLine, LOAD_TOOLS_TOOL } from '../../tools/load-tools';
import {
  type ConnectableServer,
  isMcp,
  type McpSessionTool,
  type SessionTool,
} from '../../tools/tool-registry';
import { listSection } from './state-message';
import type { StepTools } from './turn-tools';

/** The first line of each list: it tells the list from the others, so the line that ends it names it. */
export const CATALOGUE_HEADINGS = {
  agents: `Agents you may start with ${START_AGENT_TOOL}, by name:`,
  deepAgents: `Deep agents you may start with ${START_DEEP_AGENT_TOOL}, by name:`,
  skills: `Skills you may read with ${READ_SKILL_TOOL}, by name:`,
  platformTools: `Tools of the platform you may load with ${LOAD_TOOLS_TOOL}, by name:`,
  servers: `Servers you may ask the user to connect with ${CONNECT_SERVER_TOOL}, by name:`,
} as const;

/** The first line of the section that names what the model may no longer call. */
export const UNAVAILABLE_HEADING = 'Tools you cannot call now, by name:';

/** The first line of a server's list; the name is safe outside the envelope: latin letters, digits and dashes. */
export function serverToolsHeading(server: string): string {
  return `Tools of server ${server} you may load with ${LOAD_TOOLS_TOOL}, by name:`;
}

/** A section per server, so a change of one server says nothing of the others: the administrator's note, then its tools. */
function serverSections(tools: readonly McpSessionTool[]): StateSection[] {
  const servers = new Set(tools.map((tool) => tool.mcp.server));
  return [...servers].flatMap((server) => {
    const own = tools.filter((tool) => tool.mcp.server === server);
    const note = descriptionLine(own[0]?.serverNote ?? '');
    return listSection({
      key: `tools:${server}`,
      source: `tools of server ${server}`,
      author: `server ${server}`,
      heading: serverToolsHeading(server),
      lines: [
        ...(note === '' ? [] : [`Note of the administrator: ${note}`]),
        ...own.map(catalogueLine),
      ],
    });
  });
}

/**
 * What the agent may start, read, load and connect now, a section each: only while the tool that does it is among the
 * candidates and the list is not empty. Names, descriptions, notes and addresses are written by people and servers, so
 * they go in the data envelope, one line each.
 */
export function catalogueSections({
  lines,
  candidates,
  toLoad,
  connectable,
}: {
  readonly lines: CatalogueLines;
  readonly candidates: StepTools['candidates'];
  /** The tools `toolsToLoad` names. */
  readonly toLoad: readonly SessionTool[];
  readonly connectable: readonly ConnectableServer[];
}): StateSection[] {
  const has = (name: string): boolean =>
    candidates.some((tool) => tool.name === name);
  const records = (
    key: string,
    tool: string,
    source: string,
    heading: string,
    names: readonly string[],
  ): StateSection[] =>
    has(tool)
      ? listSection({
          key,
          source,
          author: 'users',
          heading,
          lines: names.map((line) => `- ${line}`),
        })
      : [];
  return [
    ...records(
      'start:agents',
      START_AGENT_TOOL,
      'agents to start',
      CATALOGUE_HEADINGS.agents,
      lines.agents,
    ),
    ...records(
      'start:deep',
      START_DEEP_AGENT_TOOL,
      'deep agents to start',
      CATALOGUE_HEADINGS.deepAgents,
      lines.deepAgents,
    ),
    ...records(
      'skills',
      READ_SKILL_TOOL,
      'skills to read',
      CATALOGUE_HEADINGS.skills,
      lines.skills,
    ),
    ...(has(LOAD_TOOLS_TOOL)
      ? [
          ...listSection({
            key: 'tools',
            source: 'tools of the platform',
            author: 'platform',
            heading: CATALOGUE_HEADINGS.platformTools,
            lines: toLoad.filter((tool) => !isMcp(tool)).map(catalogueLine),
          }),
          ...serverSections(toLoad.filter(isMcp)),
        ]
      : []),
    ...(has(CONNECT_SERVER_TOOL)
      ? listSection({
          key: 'connect',
          source: 'servers to connect',
          author: 'administrators',
          heading: CATALOGUE_HEADINGS.servers,
          lines: connectable.map(serverLine),
        })
      : []),
  ];
}

/**
 * The tools the model was described and cannot call now (`unavailableTools`): the list of tools of the request still
 * holds them. The names come from the history, which a person may have imported, so they go in the data envelope; what
 * to do is the platform's words after it. The cause is not told.
 */
export function unavailableSections(names: readonly string[]): StateSection[] {
  return listSection({
    key: 'unavailable',
    source: 'tools you cannot call',
    author: 'users and servers',
    heading: UNAVAILABLE_HEADING,
    lines: names.map((name) => `- ${descriptionLine(name)}`),
  }).map((section) => ({
    ...section,
    text: `${section.text}\nA call of any of them is refused, though your tool list may still hold it. Go on without them; the other tools of the list work.`,
  }));
}
