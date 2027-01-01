import preview from '#.storybook/preview';

import { ImageFilename, ImagePreview, ImageRoot } from '@ui/elements/image';

const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#8a9bb0"/><circle cx="160" cy="90" r="50" fill="#e8c468"/></svg>',
)}`;

const meta = preview.meta({
  title: 'Components/Images and files/Image',
  component: ImagePreview,
  args: { src: PICTURE, errorLabel: "The picture didn't load" },
  parameters: {
    docs: {
      description: {
        component: `A picture in the feed: its frame, its preview while it loads and when it failed, and its name.

The picture's own alternative text is empty: the button around it names it. A failed picture says so in words.`,
      },
    },
  },
  render: (args) => (
    <ImageRoot className="w-80 flex-col">
      <ImagePreview {...args} />
    </ImageRoot>
  ),
});

export const Loaded = meta.story();

export const Failed = meta.story({ args: { src: 'data:image/png;base64,x' } });

export const WithName = meta.story({
  render: (args) => (
    <div className="flex w-80 flex-col gap-1">
      <ImageRoot>
        <ImagePreview {...args} />
      </ImageRoot>
      <ImageFilename>latency-by-release.png</ImageFilename>
    </div>
  ),
});
