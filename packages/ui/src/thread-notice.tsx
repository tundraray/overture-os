'use client';

import {
  CheckIcon,
  CopyIcon,
  SearchXIcon,
  ShieldOffIcon,
  SquarePenIcon,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  adminPath,
  LIBRARY_PATH,
  PROJECTS_PATH,
  spacePath,
  trackerPath,
  type AdminSection,
  type SeedTarget,
} from '@overture-os/client';
import { SCHEDULES_PATH } from '@overture-os/contracts';

import { AppLink, useAppPlatform } from './app-platform';
import { Button, buttonVariants } from './button';
import { useShellActions } from './lib/shell/shell-actions';
import { useShellServices } from './lib/shell/shell-services';
import { pageTitle } from './page-title';
import { useCopyToClipboard } from './use-copy-to-clipboard';
import { useDocumentTitle } from './use-document-title';

export type ThreadNoticeProps =
  | {
      variant: 'not-found';
      /** The message field the screen took the place of: what was typed there can be copied. */
      typedIn: SeedTarget;
      onNewChat: () => void;
    }
  | {
      variant: 'load-error' | 'deleted';
      /** "Retry"; shown for `load-error` only. */
      onRetry?: () => void;
      onNewChat: () => void;
    }
  /** AD-02 (MC-19): a panel address opened without the administrator right. */
  | { variant: 'no-access' }
  /** AD-15 (MC-34): a panel record that does not exist; "Back to list" opens its section's list. */
  | { variant: 'record-not-found'; section: AdminSection }
  /**
   * RV-02 (MC-6): a library record page the API answered 404. One screen for a foreign personal, closed,
   * deleted and missing record, naming nothing of the record (ADR-0016).
   */
  | { variant: 'library-not-found' }
  /** RV-01, the error (MC-6): a library record page could not be read. */
  | { variant: 'library-load-error'; onRetry: () => void }
  /** schedules SH-08 (MC-13): a foreign, deleted or missing schedule. */
  | { variant: 'schedule-not-found' }
  /** schedules SH-05 «Error» (MC-8): the schedule page could not be read. */
  | { variant: 'schedule-load-error'; onRetry: () => void }
  /** task-tracker TT-12 (MC-14): a foreign, deleted or missing task. */
  | { variant: 'task-not-found' }
  /** task-tracker TT-08 «Error» (MC-6): the task could not be read. */
  | { variant: 'task-load-error'; onRetry: () => void }
  /** A project's page for a closed or missing project: one screen for both, naming nothing of it. */
  | { variant: 'project-not-found'; typedIn: SeedTarget }
  /** An app's page for a deleted, closed or missing app: one screen for all three, naming nothing of the app. */
  | { variant: 'app-not-found' }
  /** An app's page could not be read. */
  | { variant: 'app-load-error'; onRetry: () => void }
  /** The page of a deleted, closed or missing document or file: one screen for all three. */
  | { variant: 'item-not-found' }
  /** The page of a document or a file could not be read. */
  | { variant: 'item-load-error'; onRetry: () => void };

type ScreenVariant = Exclude<ThreadNoticeProps['variant'], 'deleted'>;

/** The `shell.notice` entry of each variant: its title and description. */
const COPY = {
  'not-found': 'notFound',
  'load-error': 'loadError',
  deleted: 'deleted',
  'no-access': 'noAccess',
  'record-not-found': 'recordNotFound',
  'library-not-found': 'libraryNotFound',
  'library-load-error': 'libraryLoadError',
  'schedule-not-found': 'scheduleNotFound',
  'schedule-load-error': 'scheduleLoadError',
  'task-not-found': 'taskNotFound',
  'task-load-error': 'taskLoadError',
  'project-not-found': 'projectNotFound',
  'app-not-found': 'appNotFound',
  'app-load-error': 'appLoadError',
  'item-not-found': 'itemNotFound',
  'item-load-error': 'libraryLoadError',
} as const satisfies Record<ThreadNoticeProps['variant'], string>;

/**
 * TH-06 / TH-07 replace the feed: the same screen for a foreign, missing or deleted thread (AC-14.2), with focus on its h1.
 * The panel shows the same screen with MC-19 and MC-34,
 * a library record page with MC-6 (RV-02 and its load error), a schedule page with schedules MC-13 and MC-8, a tracker task with task-tracker MC-14 and MC-6.
 * `deleted` (E-8, TH-07 «Deleted while open») is the inline notice the feed shows in place of the TH-08 block.
 */
export function ThreadNotice(props: ThreadNoticeProps) {
  const t = useTranslations('shell');
  switch (props.variant) {
    case 'deleted':
      return <DeletedInlineNotice onNewChat={props.onNewChat} />;
    case 'no-access':
      return (
        <NoticeScreen variant={props.variant} Icon={ShieldOffIcon}>
          <AppLink href="/" className={buttonVariants()}>
            {t('notice.toChat')}
          </AppLink>
        </NoticeScreen>
      );
    case 'record-not-found':
      return (
        <NoticeScreen variant={props.variant} Icon={SearchXIcon}>
          <AppLink href={adminPath(props.section)} className={buttonVariants()}>
            {t('notice.toList')}
          </AppLink>
        </NoticeScreen>
      );
    case 'library-not-found':
      return (
        <NoticeScreen
          variant={props.variant}
          Icon={SearchXIcon}
          tab={pageTitle(t('notice.libraryNotFound.title'))}
        >
          <AppLink href={LIBRARY_PATH} className={buttonVariants()}>
            {t('notice.toLibrary')}
          </AppLink>
        </NoticeScreen>
      );
    case 'schedule-not-found':
      return (
        <NoticeScreen
          variant={props.variant}
          Icon={SearchXIcon}
          tab={pageTitle(t('notice.scheduleNotFound.title'))}
        >
          <AppLink href={SCHEDULES_PATH} className={buttonVariants()}>
            {t('notice.toSchedules')}
          </AppLink>
        </NoticeScreen>
      );
    case 'task-not-found':
      return (
        <NoticeScreen
          variant={props.variant}
          Icon={SearchXIcon}
          tab={pageTitle(t('notice.taskNotFound.title'))}
        >
          <AppLink href={trackerPath()} className={buttonVariants()}>
            {t('notice.toTasks')}
          </AppLink>
        </NoticeScreen>
      );
    case 'project-not-found':
      return (
        <NoticeScreen
          variant={props.variant}
          Icon={SearchXIcon}
          tab={pageTitle(t('notice.projectNotFound.title'))}
        >
          <AppLink href={PROJECTS_PATH} className={buttonVariants()}>
            {t('notice.toProjects')}
          </AppLink>
          <CopyTyped target={props.typedIn} />
        </NoticeScreen>
      );
    case 'app-not-found':
      return (
        <NoticeScreen
          variant={props.variant}
          Icon={SearchXIcon}
          tab={pageTitle(t('notice.appNotFound.title'))}
        >
          <AppLink href={spacePath()} className={buttonVariants()}>
            {t('notice.toSpace')}
          </AppLink>
        </NoticeScreen>
      );
    case 'item-not-found':
      return (
        <NoticeScreen
          variant={props.variant}
          Icon={SearchXIcon}
          tab={pageTitle(t('notice.itemNotFound.title'))}
        >
          <AppLink href={spacePath()} className={buttonVariants()}>
            {t('notice.toSpace')}
          </AppLink>
        </NoticeScreen>
      );
    case 'library-load-error':
    case 'schedule-load-error':
    case 'task-load-error':
    case 'app-load-error':
    case 'item-load-error':
      return (
        <NoticeScreen variant={props.variant}>
          <Button onClick={props.onRetry}>{t('notice.retry')}</Button>
        </NoticeScreen>
      );
    case 'not-found':
    case 'load-error': {
      const canRetry =
        props.variant === 'load-error' && props.onRetry !== undefined;
      return (
        <NoticeScreen variant={props.variant}>
          {canRetry && (
            <Button onClick={props.onRetry}>{t('notice.retry')}</Button>
          )}
          <Button
            variant={canRetry ? 'outline' : 'default'}
            onClick={props.onNewChat}
          >
            <SquarePenIcon aria-hidden />
            {t('sidebar.newChat')}
          </Button>
          {props.variant === 'not-found' && (
            <CopyTyped target={props.typedIn} />
          )}
        </NoticeScreen>
      );
    }
  }
}

/** Copies the unsent text of the field that is gone; nothing when it was empty. */
export function CopyTyped({ target }: { target: SeedTarget }) {
  const t = useTranslations('shell.notice');
  const { composerSeed, currentUser } = useShellServices();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const known = useStore(currentUser, (state) => state.user !== null);
  // A field that was not opened here since the reload has its text only in the storage.
  useEffect(() => {
    if (known) composerSeed.open(target);
  }, [composerSeed, known, target]);
  const text = useStore(composerSeed, (state) => state.typed.get(target) ?? '');
  if (text === '') return null;
  return (
    <Button variant="outline" onClick={() => void copyToClipboard(text)}>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? t('typedCopied') : t('copyTyped')}
    </Button>
  );
}

type NoticeScreenProps = {
  variant: ScreenVariant;
  /** 24 px above the heading (the panel's AD-02, AD-15). */
  Icon?: LucideIcon;
  /** The tab title, where the screen owns the tab (RV-02 "Not found — Overture OS"); others leave it to the shell. */
  tab?: string;
  children: ReactNode;
};

/** The full-area notice: its h1 takes focus (tabIndex −1), its actions sit under the reason. */
function NoticeScreen({ variant, Icon, tab, children }: NoticeScreenProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const t = useTranslations('shell.notice');
  const title = t(`${COPY[variant]}.title`);
  const { useScreenTitle } = useAppPlatform();
  useDocumentTitle(tab);
  // A closed project's window tab is named by the app itself: the project's own name returns with the access.
  useScreenTitle(
    tab === undefined || variant === 'project-not-found' ? undefined : title,
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, [variant]);

  return (
    <section
      aria-labelledby={headingId}
      className="flex h-full flex-1 flex-col items-center justify-center gap-2 px-4 text-center"
    >
      {Icon !== undefined && (
        <Icon aria-hidden className="mb-2 size-6 text-muted-foreground" />
      )}
      <h1
        ref={headingRef}
        id={headingId}
        tabIndex={-1}
        className="text-display font-semibold outline-none"
      >
        {title}
      </h1>
      <p className="text-muted-foreground text-body">
        {t(`${COPY[variant]}.description`)}
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>
    </section>
  );
}

/**
 * E-8: h2 (the header keeps the page h1), the reason in an alert announced once, "New chat" described by it.
 * The composer is hidden while this shows; when focus was in it, focus falls back to <body> and moves to "New chat" (UXRD 7.4).
 */
function DeletedInlineNotice({ onNewChat }: { onNewChat: () => void }) {
  const headingId = useId();
  const reasonId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const t = useTranslations('shell');

  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) buttonRef.current?.focus();
  }, []);

  return (
    <section
      aria-labelledby={headingId}
      className="border-border bg-background mt-2 flex flex-col items-start gap-1 rounded-md border p-3 text-ui"
    >
      <h2 id={headingId} className="text-foreground font-medium">
        {t('notice.deleted.title')}
      </h2>
      <p id={reasonId} role="alert" className="text-muted-foreground">
        {t('notice.deleted.description')}
      </p>
      <Button
        ref={buttonRef}
        size="sm"
        className="mt-2"
        aria-describedby={reasonId}
        onClick={onNewChat}
      >
        <SquarePenIcon aria-hidden />
        {t('sidebar.newChat')}
      </Button>
    </section>
  );
}

/** Slot `ThreadComponents.DeletedNotice`: the E-8 notice wired to the shell's "New chat". */
export function DeletedNotice() {
  const { newChat } = useShellActions();
  return <ThreadNotice variant="deleted" onNewChat={newChat} />;
}
