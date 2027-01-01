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
        'Rules',
        [
          'Introduction',
          'Typography',
          'Color',
          'Keyboard',
          'Density',
          'Shape',
          'Motion',
          'Icons',
          'Formats',
          'Themes',
        ],
        'Screens',
        [
          'Chat',
          'Assistant',
          'Tasks',
          'Projects',
          'Library',
          'Space',
          'Notifications',
          'Archive',
          'Account',
          'Admin',
          'Login',
        ],
        'Components',
        [
          'Buttons',
          'Fields',
          'Choice',
          'Forms',
          'Dialogs',
          'Menus and hints',
          'Navigation',
          'Tables and lists',
          'Status',
          'Loading and errors',
          'Page layout',
          'Images and files',
        ],
        'Blocks',
        [
          'App shell',
          'Account',
          'Sign-in',
          'Chat list',
          'Chat header',
          'Chat messages',
          'Chat notices',
          'Chat composer',
          'Answer content',
          'Agent steps',
          'Sub-agents',
          'Chat cards',
          'Decision cards',
          'Questions and forms',
          'Side panel',
          'Local CLI',
          'Documents',
          'Tasks',
          'Projects',
          'Library',
          'Library dialogs',
          'Space',
          'Generated apps',
          'Activities and agent tab',
          'Training',
          'Admin panel',
          'Admin users and roles',
          'Admin servers',
          'Admin models',
          'Admin settings',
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
