'use client';

import { LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { INSTRUCTIONS_MAX_LENGTH } from '@overture-os/contracts';
import {
  Button,
  CAPTION,
  cn,
  Counter,
  describeRefusal,
  FormError,
  FormWarning,
  InstructionOverflowError,
  isSaveShortcut,
  PageHeader,
  SCREEN_EDIT,
  Skeleton,
  Textarea,
  textOverflow,
  useAdminTitles,
  useSavedShown,
  useShellServices,
} from '@overture-os/ui';

import { adminApi } from '@/features/admin/admin-api';
import { useResource } from '@/hooks/use-resource';
import { logger } from '@/lib/logger';

const LOG_EVENT = 'admin: organisation instructions';

/** "Agent instructions": the organisation's text that every user's agents receive. */
export function InstructionsSection() {
  const titles = useAdminTitles();
  const title = titles.section('instructions');
  return (
    <>
      <PageHeader area={titles.panel} title={title} />
      <InstructionsText title={title} />
    </>
  );
}

/** Reads the text on open and shows no field until it is there, so an empty field never reads as an empty instruction. */
function InstructionsText({ title }: { title: string }) {
  const t = useTranslations('common.instructionField');
  const headingId = useId();
  const resource = useResource(adminApi.instructions.get, 'admin:instructions');
  const saved = resource.data?.text;

  const body = () => {
    if (saved !== undefined) {
      return (
        <InstructionsEditor
          title={title}
          headingId={headingId}
          initial={saved}
        />
      );
    }

    if (resource.status === 'loading') {
      return (
        <>
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-[calc(6*26px+18px)] w-full" />
        </>
      );
    }

    return (
      <>
        <h2 className="text-heading font-semibold">{title}</h2>
        <div className="flex flex-col items-start gap-2">
          <p className="text-foreground text-ui">{t('loadFailed')}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={resource.reload}
          >
            {t('retry')}
          </Button>
        </div>
      </>
    );
  };

  return (
    <section
      aria-labelledby={saved === undefined ? undefined : headingId}
      className="flex max-w-160 flex-col gap-3"
    >
      {body()}
    </section>
  );
}

/** The section once its text is read: the changed mark, the save row, Ctrl+S and the leave question. */
function InstructionsEditor({
  title,
  headingId,
  initial,
}: {
  title: string;
  headingId: string;
  initial: string;
}) {
  const tSection = useTranslations('admin.instructions');
  const t = useTranslations('common.instructionField');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const { leaveGuard } = useShellServices();
  const id = useId();
  const descriptionId = `${id}-description`;
  const counterId = `${id}-counter`;
  const errorId = `${id}-error`;
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial);
  const [tooLong, setTooLong] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const savedShown = useSavedShown(justSaved);
  const [formError, setFormError] = useState<ReactNode>(null);
  const savingRef = useRef(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const changed = text !== saved;

  useEffect(() => {
    if (changed) leaveGuard.hold(SCREEN_EDIT, { kind: 'instructions', title });
    else leaveGuard.release(SCREEN_EDIT);
  }, [changed, title, leaveGuard]);

  useEffect(() => () => leaveGuard.release(SCREEN_EDIT), [leaveGuard]);

  const change = (next: string): void => {
    setText(next);
    setTooLong(false);
    setJustSaved(false);
  };

  async function save(): Promise<void> {
    if (savingRef.current || !changed) return;

    setFormError(null);

    if (textOverflow(text, INSTRUCTIONS_MAX_LENGTH) > 0) {
      setTooLong(true);
      fieldRef.current?.focus();
      return;
    }

    savingRef.current = true;
    setSaving(true);

    try {
      const answer = await adminApi.instructions.save({ text });
      // The log names the save and the length, never the text.
      logger.info(`${LOG_EVENT}: saved`, { length: answer.text.length });
      setSaved(answer.text);
      setText(answer.text);
      setJustSaved(true);
    } catch (cause) {
      const refusal = describeRefusal(tErrors, cause, {
        logEvent: LOG_EVENT,
        logger,
      });

      if (refusal !== null) setFormError(refusal.text);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  // Runs after the commit that enables the field again, so focus lands on "Save".
  useEffect(() => {
    if (justSaved) saveRef.current?.focus();
  }, [justSaved]);

  const onFieldKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!isSaveShortcut(event)) return;

    event.preventDefault();
    void save();
  };

  const describedBy = [descriptionId, counterId, tooLong ? errorId : null]
    .filter((part) => part !== null)
    .join(' ');

  return (
    <>
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-heading font-semibold">
          {title}
        </h2>
        <p id={descriptionId} className={cn(CAPTION, 'text-muted-foreground')}>
          {tSection('description')}
        </p>
      </div>
      <FormWarning>{tSection('warning')}</FormWarning>
      <div className="flex flex-col gap-1">
        <Textarea
          ref={fieldRef}
          value={text}
          disabled={saving}
          placeholder={tSection('placeholder')}
          aria-labelledby={headingId}
          aria-describedby={describedBy}
          aria-invalid={tooLong || undefined}
          onChange={(event) => change(event.target.value)}
          onKeyDown={onFieldKeyDown}
          className="min-h-[calc(6*26px+18px)] text-reading md:max-h-[50vh] md:overflow-y-auto"
        />
        <Counter id={counterId} left={INSTRUCTIONS_MAX_LENGTH - text.length} />
        {tooLong && (
          <InstructionOverflowError id={errorId}>
            {t('cut', {
              count: textOverflow(text, INSTRUCTIONS_MAX_LENGTH),
            })}
          </InstructionOverflowError>
        )}
      </div>
      {formError !== null && <FormError>{formError}</FormError>}
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 max-[30rem]:flex-col max-[30rem]:items-stretch">
        <div className={cn(CAPTION, 'text-muted-foreground min-w-0')}>
          {changed && (
            <p className="animate-in fade-in-0 flex items-center gap-1.5 duration-(--duration-fast)">
              <span
                aria-hidden
                className="bg-muted-foreground size-1.5 shrink-0 rounded-full"
              />
              {t('changed')}
            </p>
          )}
          <p aria-live="polite">
            {savedShown && !changed && (
              <span className="animate-in fade-in-0 duration-(--duration-fast)">
                {tCommon('saved')}
              </span>
            )}
          </p>
        </div>
        <div className="flex gap-2 max-[30rem]:flex-col max-[30rem]:items-stretch">
          {changed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => change(saved)}
            >
              {t('discard')}
            </Button>
          )}
          <Button
            ref={saveRef}
            type="button"
            size="sm"
            className="aria-disabled:opacity-50"
            aria-disabled={!changed || undefined}
            aria-busy={saving || undefined}
            onClick={() => void save()}
          >
            {saving && <LoaderCircle className="animate-spin" aria-hidden />}
            {saving ? tCommon('saving') : t('save')}
          </Button>
        </div>
      </div>
    </>
  );
}
