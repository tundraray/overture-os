import {
  isStartable,
  type RecordBody,
  type StartableBody,
} from '@overture-os/contracts';
import type { LibraryRecord } from '../library.types';
import { hasHolders, listedName } from './record-view';

/**
 * The texts the main chat reads from `list_records` and `read_record` (deep-agents design-agent-types.md,
 * DC-7; pure-decision.md): pure functions over what `LibraryChatService` and
 * `McpAccounts` read for the user. Nothing here decides who sees what: the records are the ones the
 * library let through, the servers the ones the user may use with the tools he has a right to.
 */

/**
 * Whose a record is to the user: his own, a record of a plugin he turned on, a colleague's he holds
 * (design-library KD-10), or a system one (plugins KD-3).
 */
export type RecordOwnership = 'own' | 'plugin' | 'shared_with_you' | 'system';

/** The body of a record the chat reads: an agent, a deep agent or an app. */
type ChatBody = StartableBody | Extract<RecordBody, { kind: 'app' }>;

/**
 * A record as the chat reads it: the header, whose it is, whether it is shared, and its content. The chat
 * reads no skill: its record tools answer a skill as a missing record. It reads an app,
 * so `edit_app` in another conversation finds the app and its program.
 */
export interface ChatRecord {
  readonly id: string;
  readonly kind: ChatBody['kind'];
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly ownership: RecordOwnership;
  /** The record has at least one holder. */
  readonly shared: boolean;
  readonly body: ChatBody;
}

/** A server the user may use and the names of its tools he has a right to call. */
export interface UsableServer {
  readonly server: string;
  readonly tools: readonly string[];
}

/** Upper bound of a `list_records` answer, so dozens of servers do not eat the chat's context (Risks). */
const RECORD_LIST_MAX_CHARS = 16_000;

const OWNERSHIP_LABELS: Record<RecordOwnership, string> = {
  own: 'yours',
  plugin: 'plugin',
  shared_with_you: 'shared with you',
  system: 'system',
};

/**
 * The chat's reading of a stored record the user may see, a plugin's record under `plugin:name`; a skill and a
 * plugin are none of the chat's.
 */
export function chatRecordOf(
  record: LibraryRecord,
  viewerId: string,
): ChatRecord | null {
  const { body } = record;
  if (!isStartable(body) && body.kind !== 'app') return null;
  return {
    id: record.id,
    kind: body.kind,
    name: listedName(record),
    description: record.description,
    version: record.version,
    ownership: ownershipOf(record, viewerId),
    shared: hasHolders(record),
    body,
  };
}

/** The list holds built-in, own, held and plugin records (KD-3, design-library KD-10). */
function ownershipOf(
  record: Pick<LibraryRecord, 'ownerId' | 'plugin'>,
  viewerId: string,
): RecordOwnership {
  if (record.ownerId === null) return 'system';
  if (record.plugin !== null) return 'plugin';
  return record.ownerId === viewerId ? 'own' : 'shared_with_you';
}

/** A description may hold line breaks; in a list it stays on its record's line. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function sharingLabel(shared: boolean): string {
  return shared ? 'shared' : 'not shared';
}

/**
 * The answer of `list_records` and of the test run's `library_overview` (create-and-test design-trainer-dialog.md,
 * KD-4): one line per record (id, kind, name, whose, shared or not, description),
 * then the servers the user may use with the tools he has a right to call — a server without such a
 * tool is not named. Past `maxChars` the lines stop and a note says how many were left out.
 */
export function recordListText(
  records: readonly ChatRecord[],
  servers: readonly UsableServer[],
  maxChars: number = RECORD_LIST_MAX_CHARS,
): string {
  const lines = [
    records.length === 0
      ? 'You see no library records.'
      : 'Library records you see (id | kind | name | whose | sharing | description):',
    ...records.map(
      (record) =>
        `- ${record.id} | ${record.kind} | ${record.name} | ${OWNERSHIP_LABELS[record.ownership]} | ${sharingLabel(record.shared)} | ${oneLine(record.description)}`,
    ),
    '',
    ...serverLines(servers),
  ];
  return cutLines(lines, maxChars);
}

/** The servers the user may use with the tools he has a right to call; a server without such a tool is not named. */
function serverLines(servers: readonly UsableServer[]): string[] {
  const named = servers.filter((server) => server.tools.length > 0);
  return [
    named.length === 0
      ? 'You may use no MCP server.'
      : 'MCP servers you may use, with the tools you have the right to call (give each subagent only the servers it needs):',
    ...named.map((server) => `- ${server.server}: ${server.tools.join(', ')}`),
  ];
}

/** The lines that fit into `maxChars` with the note of the cut, or all of them. */
function cutLines(lines: readonly string[], maxChars: number): string {
  const whole = lines.join('\n');
  if (whole.length <= maxChars) return whole;
  const kept: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > maxChars) break;
    kept.push(line);
    length += line.length + 1;
  }
  const left = lines.length - kept.length;
  return `${kept.join('\n')}\n[cut: ${left} more lines are not shown, the answer is limited to ${maxChars} characters]`;
}

/**
 * The answer of `read_record`: the whole definition of a record the user sees — its header, whose it
 * is, its version and its content. The self-learning flag stands on its own line: only a person changes
 * it, so the content an edit sends back holds no flag. The skills are left out: only a person sets them.
 */
export function recordText(record: ChatRecord): string {
  const { selfLearning, content } = splitFlag(record.body);
  return [
    `Record ${record.id}`,
    `kind: ${record.kind}`,
    `name: ${record.name}`,
    `description: ${record.description}`,
    `version: ${record.version}`,
    `whose: ${OWNERSHIP_LABELS[record.ownership]}`,
    `sharing: ${sharingLabel(record.shared)}`,
    ...(selfLearning === null
      ? []
      : [
          `selfLearning: ${selfLearning} (only a person changes it, on the record's card)`,
        ]),
    `content: ${JSON.stringify(content)}`,
  ].join('\n');
}

function splitFlag(body: ChatBody): {
  selfLearning: boolean | null;
  content: object;
} {
  if (body.kind === 'app') return { selfLearning: null, content: body.content };
  if (body.kind === 'agent') {
    const { skills: _skills, ...content } = body.content;
    return { selfLearning: null, content };
  }
  const { selfLearning, skills: _skills, ...content } = body.content;
  return { selfLearning, content };
}
