import { screen, userEvent, waitFor } from 'storybook/test';
import { createTranslator, type TranslationValues } from 'use-intl';

import { LanguageSchema, type Language } from '@overture-os/contracts';
import { formats } from '@overture-os/ui';

import { catalogOf } from '@/i18n/catalog';

const translatorOf = (locale: Language) =>
  createTranslator({ locale, messages: catalogOf(locale), formats });

const TRANSLATORS = { en: translatorOf('en'), ru: translatorOf('ru') };

/** A text of the catalogue in the language the page shows now, so it is read inside a `play`, not when the file loads. */
export const text = (
  key: Parameters<ReturnType<typeof translatorOf>>[0],
  values?: TranslationValues,
): string =>
  TRANSLATORS[LanguageSchema.parse(document.documentElement.lang)](key, values);

/** Matches a name that goes on after `start`, such as a choice named together with its hint. */
export const startingWith = (start: string) => (name: string) =>
  name.startsWith(start);

/** A whole screen reads its data before a control appears. */
export const SLOW = { timeout: 30_000 };

/** The first element at `selector` under `root`, once it is there; without `root` in the whole page, portals included. */
export const find = (
  selector: string,
  root: ParentNode = document,
): Promise<HTMLElement> =>
  waitFor(() => {
    const found = root.querySelector<HTMLElement>(selector);
    if (found === null) throw new Error(`No ${selector}`);

    return found;
  }, SLOW);

/** A `play` that presses the elements at `selectors`, one after another. */
export const press =
  (...selectors: string[]) =>
  async () => {
    for (const selector of selectors) {
      await userEvent.click(await find(selector));
    }
  };

/** A `play` that presses the first button with this name, once it is there; a name of the interface is given as `() => text(...)`. */
export const pressButton =
  (name: string | RegExp | (() => string)) => async () => {
    const [button] = await screen.findAllByRole(
      'button',
      { name: typeof name === 'function' ? name() : name },
      SLOW,
    );

    await userEvent.click(button!);
  };
