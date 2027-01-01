import preview from '#.storybook/preview';

const PICTURES = [
  {
    name: 'Browser tab',
    size: 32,
    src: new URL('../../../web/src/app/icon.svg', import.meta.url).href,
  },
  {
    name: 'Browser tab, a decision waits',
    size: 32,
    src: new URL('../../../web/public/icon-attention.svg', import.meta.url)
      .href,
  },
  {
    name: 'Apple home screen',
    size: 96,
    src: new URL('../../../web/src/app/apple-icon.png', import.meta.url).href,
  },
  {
    name: 'Installed app',
    size: 96,
    src: new URL('../../../web/public/icon-192.png', import.meta.url).href,
  },
  {
    name: 'Installed app, large',
    size: 192,
    src: new URL('../../../web/public/icon-512.png', import.meta.url).href,
  },
  {
    name: 'Notification badge in the status bar',
    size: 96,
    src: new URL('../../../web/public/badge-96.png', import.meta.url).href,
  },
];

function AppIcon() {
  return (
    <ul className="flex flex-wrap items-end gap-8">
      {PICTURES.map(({ name, size, src }) => (
        <li key={name} className="flex flex-col items-center gap-2">
          <img
            src={src}
            alt=""
            width={size}
            height={size}
            className="bg-neutral-500"
          />
          <span className="text-caption text-muted-foreground">{name}</span>
        </li>
      ))}
    </ul>
  );
}

const meta = preview.meta({
  title: 'Blocks/App shell/App icon',
  component: AppIcon,
  parameters: {
    docs: {
      description: {
        component: `The pictures of the product outside the page: the browser tab, the installed app and the notification.

- The mark is a ring over a tile, without letters or numbers. The number of waiting decisions stands in the tab's title, not on the icon.
- The attention dot is only on the browser tab: it appears while a decision waits for the user and leaves with the last one, without animation. The title already says the same, so the icon is not the only sign.
- The installed app is labelled "Overture OS". The icon keeps its own colours in every theme.
- A screen reader does not voice the tab icon; the count in the title says the same.
- The status bar badge is one colour: only its shape shows.`,
      },
    },
  },
});

export const Pictures = meta.story();
