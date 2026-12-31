'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  describeApiError,
  userApi,
  type CurrentUserStore,
} from '@overture-os/client';
import { ASSISTANT_NAME_MAX_LENGTH } from '@overture-os/contracts';

import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import { Input } from '../../input';
import { Label } from '../../label';
import { useShellServices } from '../../lib/shell/shell-services';

/**
 * The name the user gives the assistant, saved by the button; an empty field brings the default back. The menu, the
 * header and the replies take the saved name from the user's record at once.
 */
export function AssistantSection({
  currentUser,
}: {
  currentUser: CurrentUserStore;
}) {
  const t = useTranslations('account.assistant');
  const logger = useLogger();
  const { announcer } = useShellServices();
  const headingId = useId();
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const user = useStore(currentUser, (state) => state.user);
  /** `null` — the field shows the saved name. */
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (failed) fieldRef.current?.focus();
  }, [failed]);

  if (user === null) return null;

  const value = draft ?? user.assistant.name ?? '';

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    const name = value.trim();
    setFailed(false);
    setSaving(true);

    try {
      await userApi.saveAssistantName(name);
      logger.info('account: assistant name saved');
      currentUser.setAssistantName(name === '' ? null : name);
      setDraft(null);
      announcer.getState().announce('account.assistant.announced');
    } catch (cause) {
      logger.error(
        'account: assistant name save failed',
        describeApiError(cause),
      );

      setFailed(true);
      announcer.getState().announce('account.assistant.saveFailed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="text-heading font-semibold">
        {t('heading')}
      </h2>
      {/* settings-form: the fields stand at the column's left edge, no wider than 600 px. */}
      <form
        noValidate
        onSubmit={handleSubmit}
        className="flex max-w-150 flex-col items-start gap-1.5"
      >
        <Label htmlFor={fieldId}>{t('name')}</Label>
        <Input
          ref={fieldRef}
          id={fieldId}
          value={value}
          maxLength={ASSISTANT_NAME_MAX_LENGTH}
          readOnly={saving}
          autoComplete="off"
          aria-invalid={failed || undefined}
          aria-describedby={failed ? `${errorId} ${hintId}` : hintId}
          onChange={(event) => {
            setDraft(event.target.value);
            setFailed(false);
          }}
        />
        {failed && (
          <p id={errorId} className="text-caption text-destructive">
            {t('saveFailed')}
          </p>
        )}
        <p id={hintId} className="text-caption text-muted-foreground">
          {t('hint')}
        </p>
        <Button
          type="submit"
          className="h-9 max-sm:w-full"
          disabled={saving}
          focusableWhenDisabled
        >
          {saving ? t('saving') : t('save')}
        </Button>
      </form>
    </section>
  );
}
