import preview from '#.storybook/preview';
import { useState, type ComponentProps } from 'react';

import { diffTextLines } from '@ui/documents/line-diff';
import { TextDiff } from '@ui/documents/text-diff';
import { PROPOSAL_TEXT, TEXT } from '../testing/documents';
import { PanelTab } from '../testing/panel-tab';

const DIFF = diffTextLines(TEXT, PROPOSAL_TEXT);

const BACK = { label: 'Back to document', onBack: () => undefined };

const DECISION = {
  deciding: null,
  choosing: false,
  failed: null,
  onAccept: () => undefined,
  onReject: () => undefined,
  onTakeProposal: () => undefined,
  onKeepCurrent: () => undefined,
} as const;

/** The marks «Keep» as the proposal's view holds them. */
function Choosing({
  dropped: initial,
  ...props
}: ComponentProps<typeof TextDiff> & { dropped: number[] }) {
  const [dropped, setDropped] = useState(new Set(initial));

  const kept = new Set(
    Array.from({ length: props.diff?.places ?? 0 }, (_, at) => at).filter(
      (at) => !dropped.has(at),
    ),
  );

  return (
    <TextDiff
      {...props}
      selection={{
        kept,
        onToggle: (place) =>
          setDropped((before) => {
            const next = new Set(before);
            if (!next.delete(place)) next.add(place);

            return next;
          }),
      }}
    />
  );
}

const meta = preview.meta({
  title: 'Blocks/Documents/Text diff',
  component: TextDiff,
  args: {
    diff: DIFF,
    title: 'Changes by «Chat» · Dec 20, 14:32',
    back: BACK,
    decision: DECISION,
  },
  decorators: [
    (Story) => (
      <PanelTab>
        <Story />
      </PanelTab>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '520px' },
      description: {
        component: [
          'What would change in the saved text of a document if the person took another text (the agent’s proposal or their own edit), and what a version changed against the one before it. One column of the source text with its markup, line by line; long runs without changes are folded.',
          '',
          '**When not.** Two full copies of a long document make the reader look for the difference; labels per part do not fit free text.',
          '',
          '**Variants.** Proposal (with the decision row and, from two changed places, the marks “Keep”); your edit (no decision here: it is taken in the choice over the save row); version (no return and no decision); file edit (lines in Mono, on a decision card and in the details of a call).',
          '',
          '**Marks.** Every place is kept at first. With a place dropped “Accept” names how many of all places it applies; with none kept it is unavailable, a line under the row says so, and “Reject” still works.',
          '',
          '**Text.** Lines are shown as saved, neither rendered nor translated. An empty line is a line too. The number of hidden lines has its word in the right plural form.',
          '',
          '**Keyboard and focus.** Tab goes through the return, the marks and the folds in the order of the lines, then the decision buttons; Space toggles a mark. An opened fold takes focus on its first line. While a decision runs the buttons are `aria-disabled` and focus stays on the pressed one. A choice and an error take focus.',
          '',
          '**Screen reader.** A region named by the heading, the lines a list. The sign is hidden: an added or removed line starts with a hidden “Added:” or “Removed:”; changed words are `ins` and `del`, and the line is read whole. The summary is read as a phrase. A mark is named “Keep change {n} of {N}”. “Updated” is polite; a choice, an error and an extended proposal are alerts.',
          '',
          '**Colour** is never the only sign: the “+” or “−” is required, and a changed word has a line and weight.',
        ].join('\n'),
      },
    },
  },
});

export const Proposal = meta.story();

export const Marks = meta.story({
  render: (args) => <Choosing {...args} dropped={[]} />,
});

export const PlaceDropped = meta.story({
  render: (args) => <Choosing {...args} dropped={[0]} />,
});

export const NothingKept = meta.story({
  render: (args) => <Choosing {...args} dropped={[0, 1]} />,
});

export const YourEdit = meta.story({
  args: {
    title: 'Your edit against the current text',
    back: { ...BACK, label: 'Back to editing' },
    decision: undefined,
  },
});

export const Version = meta.story({
  args: {
    title: 'Changes in this version',
    back: undefined,
    decision: undefined,
  },
});

export const NoDifference = meta.story({
  args: { diff: diffTextLines(TEXT, TEXT) },
});

export const TooLarge = meta.story({ args: { diff: undefined } });

export const Updated = meta.story({
  args: {
    update: { text: '«Chat» updated the proposal at 14:40', alert: false },
  },
});

/** The agent extended the proposal after places were dropped: all are kept again, and it is an alert. */
export const Extended = meta.story({
  render: (args) => <Choosing {...args} dropped={[]} />,
  args: {
    update: {
      text: 'The agent extended the suggestion. Choose the parts again.',
      alert: true,
    },
  },
});

export const Deciding = meta.story({
  args: { decision: { ...DECISION, deciding: 'accept' } },
});

export const Choice = meta.story({
  args: { decision: { ...DECISION, choosing: true } },
});

export const DecisionFailed = meta.story({
  args: { decision: { ...DECISION, failed: 'accept' } },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
