import preview from '#.storybook/preview';

import {
  CurrentVersionBadge,
  VersionLine,
  VersionList,
  VersionListSkeleton,
} from '@ui/documents/version-history';

const meta = preview.meta({
  title: 'Blocks/Documents/Version history',
  component: VersionList,
  args: {
    children: (
      <>
        <li className="flex flex-col gap-1.5 py-3">
          <div className="text-caption flex items-start justify-between gap-2">
            <span>
              <VersionLine kind="Changed" who="agent" at="Nov 20, 14:32" />
            </span>
            <CurrentVersionBadge />
          </div>
          <p className="text-ui">
            The payment logs are in the index billing-api-*, the errors of the
            gateway carry the code 504.
          </p>
        </li>
        <li className="flex flex-col gap-1.5 py-3">
          <span className="text-caption">
            <VersionLine kind="Created" who="agent" at="Nov 12, 09:10" />
          </span>
          <p className="text-ui">The payment logs are in billing-api.</p>
        </li>
      </>
    ),
  },
  parameters: {
    docs: {
      description: {
        component: [
          'All versions of one memory record or notepad document, newest first: what each one was, who made it and when. From here a person brings a good version back when a run spoiled or deleted the record. Restoring erases nothing: it adds a new version with the old text, so a wrong restore can be undone too.',
          '',
          '**Variants.** With restore, for whoever may delete the record on its screen; read only; document, where a row carries no text and is a button that opens the version (see “document-versions”).',
          '',
          '**Text.** A version’s text is shown as the platform saved it and not translated; a hidden secret shows as its mask; a “Deleted” version has no text. In the history of an agent’s memory the agent’s changes are signed “agent”, without the name of the user whose run made them; “you” stands only in “My memory”. A document names both the agent and the people.',
          '',
          '**Screen reader and focus.** A numbered list, each version an item headed by its line. Restore is named “Restore the version of {date and time}”, a row of a document “Open version from {date and time}”. A restore and a conflict are announced as status, and focus goes to the line of the top version; loading and errors are status too.',
        ].join('\n'),
      },
    },
  },
});

export const Versions = meta.story();

export const Loading = meta.story({
  render: () => <VersionListSkeleton label="Versions" />,
});
