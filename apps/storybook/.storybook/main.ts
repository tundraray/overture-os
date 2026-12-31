import { fileURLToPath } from 'node:url';
import { defineMain } from '@storybook/nextjs-vite/node';
import tailwindcss from '@tailwindcss/vite';
import { mergeConfig, type Plugin } from 'vite';

const pathOf = (file: string) => fileURLToPath(new URL(file, import.meta.url));

/** Runs after the framework's own aliases, whose `next/link` lacks `onNavigate`. */
const nextLink: Plugin = {
  name: 'story-next-link',
  enforce: 'post',
  config: () => ({
    resolve: { alias: { 'next/link': pathOf('../src/next-link.tsx') } },
  }),
};

export default defineMain({
  stories: ['../src/**/*.mdx', '../src/**/*.stories.tsx'],
  storySorts: [
    {
      order: [
        'pages',
        [
          'introduction',
          'typography',
          'color',
          'keyboard',
          'density',
          'shape',
          'motion',
          'icons',
          'formats',
          'themes',
        ],
      ],
    },
  ],
  addons: ['@storybook/addon-docs', 'msw-storybook-addon'],
  framework: '@storybook/nextjs-vite',
  staticDirs: [
    {
      from: '../node_modules/msw/lib/mockServiceWorker.js',
      to: '/mockServiceWorker.js',
    },
  ],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  features: { sidebarOnboardingChecklist: false },
  viteFinal: (config) =>
    mergeConfig(config, {
      plugins: [tailwindcss(), nextLink],
      resolve: {
        tsconfigPaths: true,
        alias: {
          '@openuidev/devtools': pathOf(
            '../../../packages/ui/src/no-openui-devtools.ts',
          ),
        },
      },
    }),
});
