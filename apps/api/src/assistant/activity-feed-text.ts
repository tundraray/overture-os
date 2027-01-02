import { envelope } from '@overture-os/agents';
import type { ActivityFeedItem, ActivityLink } from '@overture-os/contracts';

import { dataText, linkTo, timeIn } from './work-overview-text';
import type { ReadMoment } from './work-overview.service';

function linkText(link: ActivityLink): string {
  switch (link.state) {
    case 'open':
      return linkTo({ name: link.title, path: link.href });
    case 'deleted':
      return `a deleted ${link.kind}`;
    case 'unavailable':
      return `a ${link.kind} closed to the user`;
  }
}

function itemText(item: ActivityFeedItem): string {
  switch (item.kind) {
    case 'run':
      return item.refusal === null
        ? 'run at its time'
        : `run at its time did not start: ${item.refusal}`;
    case 'entry':
      return [
        'entry',
        ...(item.status === null ? [] : [item.status]),
        `"${dataText(item.text, Infinity)}"`,
        ...item.links.map(linkText),
      ].join(' ');
    case 'message': {
      const files = item.fileNames.map((name) => `"${dataText(name)}"`);
      return [
        `${item.author}${files.length === 0 ? '' : ` with files ${files.join(', ')}`}:`,
        envelope('conversation with the assistant', item.author, item.text),
      ].join('\n');
    }
  }
}

/** The feed of an activity as a model reads it, the oldest first: the words whole and as data. */
export function activityFeedText(
  feed: readonly ActivityFeedItem[],
  read: ReadMoment,
): string {
  const timeOf = timeIn(read);
  return [
    'Feed of the activity, the oldest first:',
    ...feed.map((item) => `${timeOf(new Date(item.at))} ${itemText(item)}`),
  ].join('\n');
}
