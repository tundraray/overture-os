import preview from '#.storybook/preview';
import { useId, useState } from 'react';

import type { Language, ThemeId } from '@overture-os/contracts';

import { catalogOf } from '@/i18n/catalog';
import { ThemePicker, type ThemeChoice } from '@ui/elements/theme-picker';

type DemoProps = {
  language: Language;
  initial: ThemeChoice;
  organizationTheme?: ThemeId;
  failed?: boolean;
};

/** The picker with a choice of its own: a press here does not repaint the page, the toolbar does. */
function Demo({ language, initial, organizationTheme, failed }: DemoProps) {
  const [checked, setChecked] = useState(initial);
  const headingId = useId();
  const texts = catalogOf(language).account.theme;
  return (
    <div className="flex max-w-lg flex-col gap-4">
      <h2 id={headingId} className="text-heading font-semibold">
        {organizationTheme === undefined
          ? catalogOf(language).admin.appearance.heading
          : texts.heading}
      </h2>
      <ThemePicker
        labelledBy={headingId}
        checked={checked}
        organizationTheme={organizationTheme}
        onChoose={setChecked}
        hint={
          organizationTheme === undefined
            ? catalogOf(language).admin.appearance.hint
            : texts.hint
        }
        error={failed ? texts.saveFailed : null}
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Choice/Theme picker',
  parameters: {
    docs: {
      description: {
        component: [
          'A choice of one of the built-in themes, each seen before it is picked. Light or dark mode is not chosen here: it stays in the user menu.',
          '**Two variants.** The user picks their own theme: the first card is "Same as organization", with the organization\'s sample and the caption naming it, and a choice repaints the whole interface in the same frame. The administrator picks the organization\'s theme: built-in themes only, and their own screen repaints only if they follow the organization.',
          '**Saving** goes in the background and blocks nothing: the last choice wins. A refusal returns the mark, and the interface, to the saved theme and puts the reason under the grid, in the organization variant in the words of the server; focus stays where it was, and a new choice saves again.',
          '**Text.** A theme\'s name is a proper name without the word "theme". One sentence under the grid says where the choice applies.',
          '**Accessibility.** A radio group named by the heading of its section; each card is a radio named by the theme, "Same as organization" described by its caption; the sample is hidden from a screen reader. Tab reaches the chosen card, arrows move in reading order and choose, Space chooses the focused card. An applied theme is announced politely with its name, a refusal as an alert. The chosen card is told by its border, mark and weight, never by colour alone.',
        ].join('\n\n'),
      },
    },
  },
});

export const Own = meta.story({
  render: (_, { globals }) => (
    <Demo
      language={globals.language}
      initial="organization"
      organizationTheme="graphite"
    />
  ),
});

export const Organization = meta.story({
  render: (_, { globals }) => (
    <Demo language={globals.language} initial="petrol" />
  ),
});

export const SaveFailed = meta.story({
  render: (_, { globals }) => (
    <Demo
      language={globals.language}
      initial="graphite"
      organizationTheme="graphite"
      failed
    />
  ),
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
  render: (_, { globals }) => (
    <Demo
      language={globals.language}
      initial="nord"
      organizationTheme="graphite"
    />
  ),
});
