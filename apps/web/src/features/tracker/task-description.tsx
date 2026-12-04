'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { TRACKER_DESCRIPTION_MAX_LENGTH } from '@overture-os/contracts';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

/**
 * TT-06: "Description" and "Edit"; the text as written, or "Add description". The editor saves on "Save",
 * Ctrl+Enter or ⌘+Enter and cancels on Esc; a refusal keeps it open with the text. Focus goes back to the button.
 */
export function Description({
  description,
  onSave,
}: {
  description: string;
  onSave: (description: string) => Promise<boolean>;
}) {
  const t = useTranslations('tracker.task');
  const tCommon = useTranslations('common');
  const headingId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const empty = description.trim() === '';

  const close = (): void => {
    setDraft(null);
    requestAnimationFrame(() => buttonRef.current?.focus());
  };

  async function save(): Promise<void> {
    if (draft === null || saving) return;
    setSaving(true);
    const saved = await onSave(draft);
    setSaving(false);
    if (saved) close();
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      {/* One 32 px heading row with or without "Edit", as tall as the side column's heading row. */}
      <div className="flex min-h-8 items-center gap-2">
        <h2 id={headingId} className="text-sm leading-5 font-medium">
          {t('description')}
        </h2>
        {draft === null && !empty && (
          <Button
            ref={buttonRef}
            variant="ghost"
            size="sm"
            onClick={() => setDraft(description)}
          >
            {t('edit')}
          </Button>
        )}
      </div>
      {draft !== null ? (
        <div className="flex max-w-160 flex-col gap-2">
          <Textarea
            aria-labelledby={headingId}
            autoFocus
            maxLength={TRACKER_DESCRIPTION_MAX_LENGTH}
            value={draft}
            readOnly={saving}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            className="max-h-96 min-h-24 text-sm leading-5"
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={saving} onClick={() => void save()}>
              {t('save')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={close}
            >
              {tCommon('cancel')}
            </Button>
          </div>
        </div>
      ) : empty ? (
        <div>
          <Button
            ref={buttonRef}
            variant="ghost"
            size="sm"
            onClick={() => setDraft('')}
          >
            {t('addDescription')}
          </Button>
        </div>
      ) : (
        <p className="max-w-160 text-sm leading-5 whitespace-pre-wrap wrap-break-word text-foreground">
          {description}
        </p>
      )}
    </section>
  );
}
