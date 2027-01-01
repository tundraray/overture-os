import preview from '#.storybook/preview';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@ui/elements/tabs';

const meta = preview.meta({
  title: 'Components/Navigation/Tabs',
  component: Tabs,
  args: { defaultValue: 'general' },
  parameters: {
    docs: {
      description: {
        component: `Parts of one page or one record, one of them shown.

- Default: a segmented row. Line: an underline, for the parts of a record's page. The pill variant is the panel's tab row and has its own page.
- Focus enters on the selected tab; the left and right arrows move, Home and End go to the ends, Enter or Space selects. Tab leaves to the content.`,
      },
    },
  },
  render: (args) => (
    <Tabs {...args}>
      <TabsList aria-label="Server">
        <TabsTrigger value="general">General</TabsTrigger>
        <TabsTrigger value="access">Access</TabsTrigger>
        <TabsTrigger value="log" disabled>
          Log
        </TabsTrigger>
      </TabsList>
      <TabsContent value="general">The general settings.</TabsContent>
      <TabsContent value="access">Who may use it.</TabsContent>
    </Tabs>
  ),
});

export const Segmented = meta.story();

export const Line = meta.story({
  render: (args) => (
    <Tabs {...args}>
      <TabsList variant="line" aria-label="Server">
        <TabsTrigger value="general">General</TabsTrigger>
        <TabsTrigger value="access">Access</TabsTrigger>
      </TabsList>
      <TabsContent value="general">The general settings.</TabsContent>
      <TabsContent value="access">Who may use it.</TabsContent>
    </Tabs>
  ),
});
