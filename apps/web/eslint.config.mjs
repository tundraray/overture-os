import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // These components render user attachments and message images from arbitrary
    // blob:, data: and remote URLs, which next/image cannot optimize. markdown-text.tsx
    // renders https images from model answers; next/image would need a host allowlist,
    // and the model picks the host.
    files: [
      'src/features/chat/content/image.tsx',
      'src/features/chat/content/media-player.tsx',
      'src/features/chat/thread/attachment.aui.tsx',
      'src/features/chat/content/markdown-text.tsx',
    ],
    rules: { '@next/next/no-img-element': 'off' },
  },
  {
    // Interface text lives in the message catalogues (src/i18n/translations, not linted);
    // Russian text or the 'ru-RU' locale in code means a phrase escaped them. Tests are English too;
    // the exceptions are the files that check Russian itself or a non-ASCII id.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/i18n/i18n.test.tsx',
      'src/i18n/formats.test.ts',
      'src/lib/keyboard-shortcuts.test.ts',
      'src/lib/shell-route.test.ts',
      'src/features/account/language-section.test.tsx',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/[А-Яа-яЁё]/]',
          message:
            'Interface text belongs in the message catalogue (src/i18n/translations).',
        },
        {
          selector: 'TemplateElement[value.raw=/[А-Яа-яЁё]/]',
          message:
            'Interface text belongs in the message catalogue (src/i18n/translations).',
        },
        {
          selector: 'JSXText[value=/[А-Яа-яЁё]/]',
          message:
            'Interface text belongs in the message catalogue (src/i18n/translations).',
        },
        {
          selector: "Literal[value='ru-RU']",
          message:
            "Take the locale from useLocale() or useFormatter(), not 'ru-RU'.",
        },
      ],
    },
  },
  {
    // The service worker runs outside the page and outside the build (service-worker.md): it is not typechecked,
    // so lint is its only static check, and `self` — the worker's global scope — is its only global.
    files: ['public/sw.js'],
    languageOptions: { globals: { self: 'readonly' } },
    rules: { 'no-undef': 'error' },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
  ]),
]);

export default eslintConfig;
