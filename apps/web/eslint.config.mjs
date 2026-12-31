import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import { defineConfig, globalIgnores } from 'eslint/config';

import overture from '../../oxlint-rules.mjs';

/**
 * The direction between the areas that live here: `shell` fills the shared shell of `@overture-os/ui` with the admin
 * panel and imports the others; `admin` → `account`. No area imports `shell`: what it takes from the shell comes from
 * `@overture-os/ui`. Every area may also import `lib`, `components` and `hooks`. Tests compose the shell themselves
 * and are not checked.
 */
const AREAS_BELOW = { auth: [], account: [], admin: ['account'] };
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
              'Against the direction between areas: move the shared part to src/components, packages/ui or the lower area.',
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
    plugins: { overture },
    rules: {
      'overture/blank-lines': 'error',
      curly: ['error', 'multi-line', 'consistent'],
      'no-nested-ternary': 'error',
    },
  },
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
    // Interface text lives in the message catalogues (`*.json`, not linted);
    // Russian text or the 'ru-RU' locale in code means a phrase escaped them. Tests are English too;
    // the exceptions are the files that check Russian itself or a non-ASCII id.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/i18n/i18n.test.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/[А-Яа-яЁё]/]',
          message:
            'Interface text belongs in a message catalogue (packages/ui/src/translations, or src/i18n/translations for sign-in and the error pages).',
        },
        {
          selector: 'TemplateElement[value.raw=/[А-Яа-яЁё]/]',
          message:
            'Interface text belongs in a message catalogue (packages/ui/src/translations, or src/i18n/translations for sign-in and the error pages).',
        },
        {
          selector: 'JSXText[value=/[А-Яа-яЁё]/]',
          message:
            'Interface text belongs in a message catalogue (packages/ui/src/translations, or src/i18n/translations for sign-in and the error pages).',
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
