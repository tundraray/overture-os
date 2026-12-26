import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

/**
 * The direction between areas: `shell` composes every area; `training`, `schedules`, `apps`, `tracker`
 * and `search` → `chat` → `library` → `account` → `auth`; `archive` → `search`; `agents` and `notification-centre` → `chat`; `admin` → `library`.
 * An area imports the ones below it only, and never `shell`: what it takes from the shell lives in `src/lib/shell/`,
 * and what it renders of an area above it comes through `ShellServices.slots`, filled by the shell. Every area may also
 * import `lib`, `components` and `hooks`. Tests compose the shell themselves and are not checked.
 */
const AREAS_BELOW = {
  auth: [],
  account: ['auth'],
  library: ['account', 'auth'],
  chat: ['library', 'account', 'auth'],
  admin: ['library', 'account', 'auth'],
  agents: ['chat', 'library', 'account', 'auth'],
  training: ['chat', 'library', 'account', 'auth'],
  schedules: ['chat', 'library', 'account', 'auth'],
  apps: ['chat', 'library', 'account', 'auth'],
  space: ['apps', 'chat', 'library', 'account', 'auth'],
  tracker: ['chat', 'library', 'account', 'auth'],
  search: ['chat', 'library', 'account', 'auth'],
  archive: ['search', 'chat', 'library', 'account', 'auth'],
  'notification-centre': ['chat', 'library', 'account', 'auth'],
};
const AREAS = [...Object.keys(AREAS_BELOW), 'shell'];
const AREA_TESTS = ['src/**/*.test.ts', 'src/**/*.test.tsx'];
const areaRules = Object.entries(AREAS_BELOW).map(([area, below]) => ({
  files: [`src/features/${area}/**`],
  ignores: AREA_TESTS,
  rules: {
    '@typescript-eslint/no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: AREAS.filter(
              (other) => other !== area && !below.includes(other),
            ).map((other) => `@/features/${other}/**`),
            message:
              'Against the direction between areas: move the shared part to src/lib/shell, src/components or the lower area, or render it through ShellServices.slots.',
          },
        ],
      },
    ],
  },
}));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...areaRules,
  {
    // The shared layers below the areas see an area's types only, never its code.
    files: ['src/lib/**', 'src/components/**', 'src/hooks/**'],
    ignores: AREA_TESTS,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/features/**'],
              allowTypeImports: true,
              message:
                'A shared layer imports an area only as `import type`; move the code it needs below the areas.',
            },
          ],
        },
      ],
    },
  },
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
      'src/components/line-diff.test.ts',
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
