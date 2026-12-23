import { CHAT_BUILTIN_KEY, nameWinners } from '@overture-os/contracts';
import { type RecordHeader } from './record-library';

import { isTrainerRecord } from '../training/training-tree';

/**
 * Characters the lines of the chat listing may take (design-runtime.md, Runtime settings). Names
 * always stay: past the budget only descriptions are dropped.
 */
export const CHAT_LISTING_BUDGET = 12_000;

/** The mark of the user's own record in the listing (KD-4). */
const OWN_MARK = 'yours';
/** The mark of a system record, which has no author. */
const SYSTEM_MARK = 'system';

/**
 * Whether the catalogue offers the record (KD-4; plugins design-skills.md, KD-3): an agent of the user's own
 * always, another's only with its offer in the main chat; a skill only with its flag, his own too, so its author
 * can turn the model's own use off; the `chat` and `trainer` records and an app never. It decides whom the chat lists, which
 * skills any catalogue lists and which agent a message's chip may name (a skill chip takes any flag, KD-6); a
 * start by name is not limited by it (data-model KD-5, rule 1).
 */
export function inRootLaunchSet(header: RecordHeader): boolean {
  if (header.builtinKey === CHAT_BUILTIN_KEY || isTrainerRecord(header))
    return false;
  if (header.kind === 'app') return false;
  if (header.kind === 'skill') return header.offerInChat;
  return header.mine || header.offerInChat;
}

export interface ChatListingInput {
  /** The user's `listVisible`; outside the main chat, only its skills. */
  readonly headers: readonly RecordHeader[];
  /** Sessions the user started per record id; a record without a row counts 0. */
  readonly sessionCounts: ReadonlyMap<string, number>;
  readonly budget: number;
}

/** The lines of the records an agent is told it may start or read; the model gets each list as a section of the state. */
export interface CatalogueLines {
  /** Lines of the agents, for `start_agent`. */
  readonly agents: readonly string[];
  /** Lines of the deep agents, for `start_deep_agent`. */
  readonly deepAgents: readonly string[];
  /** Lines of the skills, for `read_skill`. */
  readonly skills: readonly string[];
}

export interface ChatListing extends CatalogueLines {
  /** Records whose line kept its description. */
  readonly described: number;
}

/**
 * A line of a list the model reads, built from what users typed (names, descriptions, roles): every run
 * of whitespace, line breaks included, becomes one space, so typed text never adds a line of its own —
 * a forged line with another record or the `yours` mark (design-runtime.md, Security Considerations).
 */
export function descriptionLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function whose(header: RecordHeader): string {
  if (header.mine) return OWN_MARK;
  return header.author === null ? SYSTEM_MARK : `by ${header.author.name}`;
}

/**
 * A line of a start tool (data-model design-agents.md): the name the call takes, whose
 * agent it is and, while the budget allows, the description.
 */
export function listingLine(
  header: RecordHeader,
  withDescription = true,
): string {
  const head = `${header.name} (${whose(header)})`;
  return descriptionLine(
    withDescription ? `${head} — ${header.description}` : head,
  );
}

function byName(left: RecordHeader, right: RecordHeader): number {
  const leftName = left.name.toLowerCase();
  const rightName = right.name.toLowerCase();
  if (leftName !== rightName) return leftName < rightName ? -1 : 1;
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

/** Own records first, then the others; by name without case, then by id. */
function displayOrder(left: RecordHeader, right: RecordHeader): number {
  if (left.mine !== right.mine) return left.mine ? -1 : 1;
  return byName(left, right);
}

/**
 * The records the main chat may offer, as lines of its tools (KD-4; pure-decision.md): of each name only its
 * winner (`nameWinners` of `@overture-os/contracts`), so the model never sees a name that would start another
 * agent, and only when the chat may offer it. Past the budget,
 * descriptions are dropped one by one, first from the records the user started fewer sessions
 * with; at an equal count by name without case, then by id. Names stay at any budget.
 */
export function chatListing({
  headers,
  sessionCounts,
  budget,
}: ChatListingInput): ChatListing {
  // Skills share the budget and the drop order (agent-guidance KD-7): they start no session, so they lose
  // their descriptions first.
  const offered = nameWinners(headers)
    .filter(inRootLaunchSet)
    .sort(displayOrder);
  const countOf = (header: RecordHeader): number =>
    sessionCounts.get(header.id) ?? 0;

  const described = new Set(offered.map((header) => header.id));
  let size = offered.reduce(
    (sum, header) => sum + listingLine(header, true).length,
    0,
  );
  const dropOrder = [...offered].sort(
    (left, right) => countOf(left) - countOf(right) || byName(left, right),
  );
  for (const header of dropOrder) {
    if (size <= budget) break;
    size -=
      listingLine(header, true).length - listingLine(header, false).length;
    described.delete(header.id);
  }

  const linesOf = (kind: RecordHeader['kind']): string[] =>
    offered
      .filter((header) => header.kind === kind)
      .map((header) => listingLine(header, described.has(header.id)));
  return {
    agents: linesOf('agent'),
    deepAgents: linesOf('deep_agent'),
    skills: linesOf('skill'),
    described: described.size,
  };
}
