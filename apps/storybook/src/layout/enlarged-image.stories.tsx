import preview from '#.storybook/preview';
import { useRef, useState, type ComponentProps } from 'react';

import { Button } from '@ui/elements/button';
import { EnlargedImage } from '@ui/elements/enlarged-image';

const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#8a9bb0"/><circle cx="320" cy="180" r="100" fill="#e8c468"/></svg>',
)}`;

type Props = Pick<
  ComponentProps<typeof EnlargedImage>,
  'name' | 'src' | 'open'
>;

function Opened({ name, src, open: initially }: Props) {
  const [open, setOpen] = useState(initially);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={opener} variant="outline" onClick={() => setOpen(true)}>
        Enlarge the picture
      </Button>
      <EnlargedImage
        open={open}
        onOpenChange={setOpen}
        name={name}
        src={src}
        opener={() => opener.current}
        onDownload={() => undefined}
      />
    </>
  );
}

const meta = preview.meta({
  title: 'Components/Images and files/Enlarged image',
  component: Opened,
  args: { name: 'latency-by-release.png', src: PICTURE, open: true },
  parameters: {
    docs: {
      description: {
        component: `A picture over the whole window, with its name, "Download" and "Close". It grows to twice its size at most, so it does not blur.

- A modal dialog named by the file. Focus opens on "Close" and Tab moves only between the two buttons.
- "Close", Esc and a press beside the picture close it; focus returns to what opened it.`,
      },
    },
  },
});

export const Closed = meta.story({ args: { open: false } });

export const Open = meta.story({ tags: ['!autodocs'] });

export const Failed = meta.story({
  tags: ['!autodocs'],
  args: { src: 'data:image/png;base64,x' },
});
