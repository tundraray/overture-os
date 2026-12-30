'use client';

import { useEffect, useId, useRef, useTransition } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { userApi, type CurrentUserStore } from '@overture-os/client';
import { LanguageSchema, type Language } from '@overture-os/contracts';

import { useAppPlatform } from '../../app-platform';
import { settingsHeading } from '../../focus';
import { Label } from '../../label';
import { useShellServices } from '../../lib/shell/shell-services';
import { RadioGroupItem } from '../../radio-group';

import { ChoiceGroup } from './choice-group';

/** MC-2: each language is named in itself, so the option carries its own `lang` (UXRD Accessibility). */
const OPTION_LABEL = {
  en: 'optionEn',
  ru: 'optionRu',
} as const satisfies Record<Language, string>;

/**
 * LN-01 of the i18n UXRD: the interface language, saved at once on choice (settings-form, saving in
 * place). The checked option is `CurrentUser.language`; the section reads nothing itself. After the API
 * confirms, the app redraws every text in the new language and mounted state — this group's focus included — stays;
 * the group is unavailable until the redraw ends.
 */
export function LanguageSection({
  currentUser,
}: {
  currentUser: CurrentUserStore;
}) {
  const t = useTranslations('account.language');
  const { applyLanguage, logger } = useAppPlatform();
  const { announcer } = useShellServices();
  const headingId = useId();
  const user = useStore(currentUser, (state) => state.user);
  const [refreshing, startRefresh] = useTransition();
  const savedRef = useRef(false);

  // The redraw has committed: the announcer translates with the new catalog, so MC-6 speaks the new language.
  useEffect(() => {
    if (refreshing || !savedRef.current) return;
    savedRef.current = false;
    announcer.getState().announce('account.language.announced');
  }, [refreshing, announcer]);

  if (user === null) return null;

  async function save(language: Language): Promise<void> {
    await userApi.saveLanguage(language);
    logger.info('account: language saved', { language });
    currentUser.setLanguage(language);
    savedRef.current = true;
    startRefresh(() => applyLanguage(language));
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2
        id={headingId}
        {...settingsHeading('language')}
        className="text-heading font-semibold outline-none"
      >
        {t('heading')}
      </h2>
      <div className="flex flex-col gap-1.5">
        <ChoiceGroup
          labelledBy={headingId}
          options={LanguageSchema.options}
          value={user.language}
          onSave={save}
          logEvent="account: language save"
          busy={refreshing}
          hint={
            user.language === null ? t('notChosen') : t('appliesEverywhere')
          }
          failedText={t('saveFailed')}
          className="flex flex-wrap gap-6"
        >
          {LanguageSchema.options.map((language) => (
            <Label
              key={language}
              lang={language}
              className="flex w-fit items-center gap-2 text-ui font-normal text-foreground touch:min-h-10"
            >
              <RadioGroupItem value={language} />
              {t(OPTION_LABEL[language])}
            </Label>
          ))}
        </ChoiceGroup>
      </div>
    </section>
  );
}
