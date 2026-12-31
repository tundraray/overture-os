import addonDocs from '@storybook/addon-docs';
import { definePreview } from '@storybook/nextjs-vite';
import addonMsw from 'msw-storybook-addon';

import { LanguageSchema, ThemeIdSchema } from '@overture-os/contracts';

import { AppFrame } from '../src/app-frame';
import { defaultHandlers } from '../src/handlers';

import './preview.css';

export default definePreview({
  addons: [addonDocs(), addonMsw()],
  tags: ['autodocs'],
  parameters: { nextjs: { appDirectory: true } },
  globalTypes: {
    theme: {
      description: 'Colour theme',
      toolbar: {
        title: 'Theme',
        icon: 'paintbrush',
        items: [...ThemeIdSchema.options],
        dynamicTitle: true,
      },
    },
    mode: {
      description: 'Light or dark mode',
      toolbar: {
        title: 'Mode',
        icon: 'circlehollow',
        items: ['light', 'dark'],
        dynamicTitle: true,
      },
    },
    language: {
      description: 'Interface language',
      toolbar: {
        title: 'Language',
        icon: 'globe',
        items: [...LanguageSchema.options],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'graphite', mode: 'light', language: 'en' },
  beforeEach: ({ msw, globals }) => {
    msw.use(...defaultHandlers);
    // A `play` reads the names it looks for in this language.
    document.documentElement.lang = globals.language;

    // What the app keeps between visits, such as open panel tabs and typed text, does not reach the next story.
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('aos_')) localStorage.removeItem(key);
    }
  },
  decorators: [
    (Story, { globals }) => (
      <AppFrame
        theme={globals.theme}
        mode={globals.mode}
        language={globals.language}
      >
        <Story />
      </AppFrame>
    ),
  ],
});
