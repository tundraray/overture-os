'use client';

import { LoaderCircle } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'use-intl';

import { describeApiError, projectsApi } from '@overture-os/client';
import { THREAD_TITLE_MAX_LENGTH, type Project } from '@overture-os/contracts';

import { AdminTextField } from '../../admin-form';
import { useLogger } from '../../app-platform';
import { Button } from '../../button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FULL_SCREEN_DIALOG,
} from '../../dialog';
import { useShellServices } from '../../lib/shell/shell-services';
import { useFollowUp } from '../../lib/shell/use-follow-up';

/** "New project": one name; the form mounts with the open window, so every open starts empty. */
export function NewProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The project was created while the window was open; it has closed by then. */
  onCreated: (project: Project) => void;
}) {
  const t = useTranslations('projects.new');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={FULL_SCREEN_DIALOG}>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <NewProjectForm
          onCreated={(project) => {
            onOpenChange(false);
            onCreated(project);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/** A refusal keeps the name and stands under the field. */
function NewProjectForm({
  onCreated,
}: {
  onCreated: (project: Project) => void;
}) {
  const t = useTranslations('projects.new');
  const tCommon = useTranslations('common');
  const logger = useLogger();
  const { projects } = useShellServices();
  const followUp = useFollowUp();
  const formRef = useRef<HTMLFormElement>(null);
  const id = useId();
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  const trimmed = name.trim();

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (creating || trimmed === '') return;

    setCreating(true);
    setFailed(false);

    try {
      const project = await projectsApi.create(trimmed);
      void projects.refresh();
      followUp(() => onCreated(project));
    } catch (error) {
      logger.warn('projects: create refused', describeApiError(error));
      setCreating(false);
      setFailed(true);
      formRef.current?.querySelector('input')?.focus();
    }
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <AdminTextField
        id={id}
        label={t('name')}
        maxLength={THREAD_TITLE_MAX_LENGTH}
        value={name}
        error={failed ? t('failed') : undefined}
        onChange={(next) => {
          setName(next);
          setFailed(false);
        }}
      />
      <DialogFooter>
        <DialogClose
          render={<Button type="button" variant="outline" />}
          disabled={creating}
        >
          {tCommon('cancel')}
        </DialogClose>
        <Button type="submit" disabled={creating || trimmed === ''}>
          {creating && <LoaderCircle className="animate-spin" aria-hidden />}
          {t(creating ? 'creating' : 'create')}
        </Button>
      </DialogFooter>
    </form>
  );
}
