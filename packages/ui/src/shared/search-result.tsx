'use client';

import { useRender } from '@base-ui/react/use-render';
import type { ReactElement } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { ConversationMatch, MarkedText } from '@overture-os/contracts';

import { MarkedTextView } from '../elements';
import { cn, formatListTime } from '../lib';
import { useConversationName, useProjectName } from '../lib/shell';

/** Marks a match link: ↑/↓ of the match list and ↓ from the search field move focus between these. */
export const SEARCH_RESULT_ATTRIBUTE = 'data-search-result';

/** Leave room above a result when scrolling it to the top of the feed. */
export const UPPER_THIRD_CLASS = 'scroll-mt-24';

/** Mark an answer or call block with a muted background and a line outside its left edge. */
export const SEARCH_MARK_CLASS = `${UPPER_THIRD_CLASS} data-search-target:bg-muted data-search-target:shadow-[-6px_0_0_0_var(--color-muted),-8px_0_0_0_var(--color-ring)]`;

/** Keep a user message's tinted bubble and outline it when its group/message root is marked. */
export const SEARCH_MARK_USER_BUBBLE_CLASS =
  'group-data-[search-target]/message:ring-2 group-data-[search-target]/message:ring-ring group-data-[search-target]/message:ring-inset';

/** A title found this far in would lie past the row's one-line truncation (about 20 characters fit). */
const TITLE_VISIBLE_START = 16;
/** How much of the title stays before the found word once the start is cut. */
const TITLE_LEAD = 8;

/** Where the title is cut for a found word starting at `found`. */
function titleCut(text: string, found: number): number {
  const lead = found - TITLE_LEAD;
  const space = text.lastIndexOf(' ', lead);
  // A word that would push the found one out of sight again is left out whole: the title starts at the next word.
  const next = text.indexOf(' ', lead);

  if (space >= found - TITLE_VISIBLE_START) return space + 1;

  return next !== -1 && next < found ? next + 1 : found;
}

/**
 * The title from a word boundary shortly before its first found range, after «…», when that range starts past
 * the visible start; otherwise the title as it is. Only a space is a boundary: a hyphenated word stays whole. The
 * ranges move with the text.
 * @internal
 */
export function titleAroundMark({ text, marks }: MarkedText): MarkedText {
  const first = marks[0];
  if (first === undefined || first.start <= TITLE_VISIBLE_START) {
    return { text, marks };
  }

  const cut = titleCut(text, first.start);
  const shift = cut - 1;
  return {
    text: `…${text.slice(cut)}`,
    marks: marks.map(({ start, end }) => ({
      start: start - shift,
      end: end - shift,
    })),
  };
}

/** The where-found line; null for a title match, which has no such line. The archive's found rows read it too. */
export function useWhere(match: ConversationMatch | null): string | null {
  const t = useTranslations('shell.search');
  if (!match || match.place === 'title') return null;

  const tool = match.tool ?? '';
  if (match.agent !== null) {
    return match.place === 'tool_result'
      ? t('atAgentToolResult', { name: match.agent.name, tool })
      : t('atAgent', { name: match.agent.name });
  }

  return match.place === 'tool_result'
    ? t('inToolResult', { tool })
    : t('inMessage');
}

/** The project of a found conversation: its line under the title and its words in the accessible name. */
export function useProjectOfMatch(match: ConversationMatch | null): {
  project: string | null;
  mark: string;
} {
  const t = useTranslations('projects');
  const name = useProjectName(match?.projectId ?? null);
  return name === null
    ? { project: null, mark: '' }
    : { project: t('ofChat', { name }), mark: t('matchMark', { name }) };
}

/**
 * What a match row says (search-result.md): the title, the date — «Archived · » before it for an archived
 * conversation — the project, the where-found line and the accessible name. The sidebar's row and the palette's read it.
 */
export function useMatchText(match: ConversationMatch, now: Date) {
  const t = useTranslations('shell');
  const conversationName = useConversationName();
  const format = useFormatter();
  const where = useWhere(match);
  const { project, mark } = useProjectOfMatch(match);

  const title = conversationName({
    id: match.threadId,
    title: match.title,
  });

  const listTime = formatListTime(format, match.at, now);
  const archived = match.archivedAt !== null;

  const date = archived
    ? t('search.archivedDate', { date: listTime })
    : listTime;

  const nameTitle =
    (archived ? t('search.archivedTitle', { title }) : title) + mark;

  const name =
    where === null || match.snippet === null
      ? t('search.titleMatchName', { title: nameTitle, date: listTime })
      : t('search.matchName', {
          title: nameTitle,
          where,
          date: listTime,
          snippet: match.snippet.text,
        });

  return { title, date, project, where, name };
}

export function SearchResult({
  match,
  opened,
  now,
  link,
}: {
  match: ConversationMatch;
  opened: boolean;
  now: Date;
  link: ReactElement;
}) {
  const { title, date, project, where, name } = useMatchText(match, now);

  const row = useRender({
    defaultTagName: 'button',
    render: link,
    props: {
      [SEARCH_RESULT_ATTRIBUTE]: '',
      'aria-label': name,
      'aria-current': opened ? 'true' : undefined,
      className: cn(
        'flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-foreground focus-inset touch:min-h-10',
        'hover:bg-state-hover aria-[current=true]:bg-state-active aria-[current=true]:hover:bg-state-active',
      ),
      children: (
        <>
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-ui">
              {match.place === 'title' ? (
                <MarkedTextView
                  {...titleAroundMark({ text: title, marks: match.titleMarks })}
                />
              ) : (
                title
              )}
            </span>
            <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
              {date}
            </span>
          </span>
          {project !== null && (
            <span className="truncate text-caption text-muted-foreground">
              {project}
            </span>
          )}
          {where !== null && (
            <span className="truncate text-caption text-muted-foreground">
              {where}
            </span>
          )}
          {match.snippet !== null && (
            <span className="line-clamp-2 text-caption break-words text-muted-foreground">
              <MarkedTextView {...match.snippet} />
            </span>
          )}
        </>
      ),
    },
  });

  return <li>{row}</li>;
}
