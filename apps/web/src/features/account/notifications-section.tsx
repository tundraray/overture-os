'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Share } from 'lucide-react';
import { useStore } from 'zustand';
import {
  NotificationLevelSchema,
  type NotificationLevel,
  type PushOutcome,
} from '@overture-os/contracts';
import { cn } from 'cn';
import { useShellServices } from '@/features/shell/shell-actions';
import { useEnableNotifications } from '@/features/shell/notifications/use-enable-notifications';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { describeApiError } from '@/lib/api/api-request';
import { authApi } from '@/features/auth/auth-api';
import type { CurrentUserStore } from '@/features/auth/current-user';
import { logger } from '@/lib/logger';
import { deviceLine, type BrowserTraits } from './device-line';

/** The section's anchor: MC-8 in a conversation's submenu leads here (live-feed UXRD LF-05). */
export const NOTIFICATIONS_SECTION_ID = 'notifications';

/** MC-4: "Off" has no hint. */
const LEVEL_HINT = {
  all: 'levelHint.all',
  decisions_and_failures: 'levelHint.decisions_and_failures',
  off: null,
} as const satisfies Record<NotificationLevel, string | null>;

/** The server renders no browser: it has no user agent and is not the installed app. */
const SERVER_TRAITS: BrowserTraits = {
  userAgent: '',
  maxTouchPoints: 0,
  standalone: false,
};
let clientTraits: BrowserTraits | undefined;
/** Read once per page load: none of them changes while the page is open. */
const readTraits = (): BrowserTraits =>
  (clientTraits ??= {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: window.matchMedia('(display-mode: standalone)').matches,
  });
const noSubscription = () => () => {};

/** The steps of AP-03 after the first one, which carries the browser's Share icon. */
const APPLE_STEPS = ['addToHome', 'open'] as const;

/** Under 640 px the section's buttons take the column's width (attention-push UXRD, Responsive Behavior). */
const SECTION_BUTTON = 'max-sm:w-full';

/**
 * LF-04 of the live-feed UXRD, last on "My access", extended by attention-push (UXRD AP-01–AP-03): the device line —
 * the iPhone and iPad hint, the device's connection with "Connect again", or the browser's state (MC-6) with "Turn on
 * notifications" only while the browser has not been asked and the default level is not `off`; the test button with
 * its result line; and the default level saved at once on choice (settings-form, saving in place). The checked level
 * is `CurrentUser.notificationLevel`; the group is available in every browser state, because the level belongs to the
 * employee.
 */
export function NotificationsSection({
  currentUser,
}: {
  currentUser: CurrentUserStore;
}) {
  const t = useTranslations('account.notifications');
  const { notifications } = useShellServices();
  const askBrowser = useEnableNotifications();
  const locale = useLocale();
  const headingId = useId();
  const levelHeadingId = useId();
  const hintId = useId();
  const user = useStore(currentUser, (state) => state.user);
  const permission = useStore(notifications, (state) => state.permission);
  const pushSupported = useStore(notifications, (state) => state.pushSupported);
  const device = useStore(notifications, (state) => state.device);
  const browser = useSyncExternalStore(
    noSubscription,
    readTraits,
    () => SERVER_TRAITS,
  );
  const [pending, setPending] = useState<NotificationLevel | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [testResult, setTestResult] = useState<PushOutcome | null>(null);
  // UXRD Accessibility: a change of the device line is announced only after the employee's own action.
  const [announce, setAnnounce] = useState(false);
  const itemRefs = useRef(new Map<NotificationLevel, HTMLElement>());
  const testRef = useRef<HTMLButtonElement>(null);
  const reconnectRef = useRef<HTMLButtonElement>(null);
  // The employee started a connection: its failure moves focus to "Connect again".
  const followConnect = useRef(false);
  const level = user?.notificationLevel;
  const line = deviceLine({ permission, pushSupported, device, browser });

  // settings-form, a switch or a choice: after a refusal focus stays on the level checked again.
  useEffect(() => {
    if (failed && level !== undefined) itemRefs.current.get(level)?.focus();
  }, [failed, level]);

  useEffect(() => {
    if (!followConnect.current) return;
    if (device === 'connected') followConnect.current = false;
    if (device === 'failed') {
      followConnect.current = false;
      reconnectRef.current?.focus();
    }
  }, [device]);

  if (user === null || level === undefined) return null;

  const checked = pending ?? level;

  async function choose(next: NotificationLevel): Promise<void> {
    if (pending !== null || next === level) return;
    setPending(next);
    setFailed(false);
    try {
      await authApi.saveNotificationLevel(next);
      logger.info('account: notification level saved', { level: next });
      currentUser.setNotificationLevel(next);
    } catch (cause) {
      logger.error('account: notification level save failed', {
        level: next,
        ...describeApiError(cause),
      });
      setFailed(true);
    } finally {
      setPending(null);
    }
  }

  async function enable(): Promise<void> {
    setAnnounce(true);
    await askBrowser();
    // The button is gone after the answer. A grant connects the device and focus waits on the test button
    // (attention-push UXRD, Accessibility); any other answer moves it to the level group (live-feed UXRD).
    const answered = notifications.getState();
    if (answered.permission === 'granted') {
      followConnect.current = answered.pushSupported;
      testRef.current?.focus();
    } else itemRefs.current.get(checked)?.focus();
  }

  function reconnect(): void {
    setAnnounce(true);
    // The last test's result speaks of the old connection.
    setTestResult(null);
    followConnect.current = true;
    // "Connect again" gives way to the connecting line: focus waits on the test button.
    testRef.current?.focus();
    void notifications.connect(locale);
  }

  async function sendTest(): Promise<void> {
    setSending(true);
    setTestResult(null);
    setAnnounce(true);
    setTestResult(await notifications.sendTest());
    setSending(false);
  }

  return (
    <section
      id={NOTIFICATIONS_SECTION_ID}
      aria-labelledby={headingId}
      className="flex flex-col gap-4"
    >
      <h2
        id={headingId}
        tabIndex={-1}
        data-shell-focus="notifications-heading"
        className="text-base leading-6 font-semibold outline-none"
      >
        {t('heading')}
      </h2>
      <div className="flex flex-col items-start gap-2">
        {line === 'appleHint' ? (
          <AppleHint />
        ) : (
          <p
            aria-live={announce ? 'polite' : 'off'}
            className={cn(
              'text-sm leading-5',
              line === 'connecting' && 'animate-pulse',
            )}
          >
            {line === 'connected' ||
            line === 'connecting' ||
            line === 'failed' ||
            line === 'tabOnly'
              ? t(`device.${line}`)
              : t(`browser.${line}`)}
          </p>
        )}
        {line === 'default' && level !== 'off' && (
          <Button
            variant="outline"
            size="sm"
            className={SECTION_BUTTON}
            onClick={() => void enable()}
          >
            {t('enable')}
          </Button>
        )}
        {line === 'failed' && (
          <Button
            ref={reconnectRef}
            variant="outline"
            size="sm"
            className={SECTION_BUTTON}
            onClick={reconnect}
          >
            {t('reconnect')}
          </Button>
        )}
        <Button
          ref={testRef}
          variant="outline"
          size="sm"
          className={cn(SECTION_BUTTON, 'aria-disabled:opacity-50')}
          disabled={line !== 'connected' || sending}
          // Unavailable, it stays in the Tab order: focus is not lost while connecting or sending (UXRD AP-02).
          focusableWhenDisabled
          onClick={() => void sendTest()}
        >
          {sending ? t('test.sending') : t('test.send')}
        </Button>
        {testResult === 'sent' && (
          <p role="status" className="text-xs leading-4 text-muted-foreground">
            {t('test.sent')}
          </p>
        )}
        {(testResult === 'gone' || testResult === 'unreachable') && (
          <p role="alert" className="text-xs leading-4 text-destructive">
            {t(`test.${testResult}`)}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <p id={levelHeadingId} className="text-sm leading-5 font-medium">
          {t('defaultLevel')}
        </p>
        <RadioGroup
          aria-labelledby={levelHeadingId}
          aria-describedby={hintId}
          aria-disabled={pending !== null || undefined}
          value={checked}
          onValueChange={(next) => {
            const parsed = NotificationLevelSchema.safeParse(next);
            if (parsed.success) void choose(parsed.data);
          }}
          className="flex flex-col gap-2"
        >
          {NotificationLevelSchema.options.map((option) => {
            const hint = LEVEL_HINT[option];
            return (
              <Label
                key={option}
                className="flex w-fit items-start gap-2 text-sm leading-5 font-normal text-foreground touch:min-h-10"
              >
                <RadioGroupItem
                  value={option}
                  className="mt-0.5"
                  ref={(node: HTMLElement | null) => {
                    if (node === null) itemRefs.current.delete(option);
                    else itemRefs.current.set(option, node);
                  }}
                />
                <span className="flex flex-col sm:flex-row sm:gap-3">
                  <span>{t(`level.${option}`)}</span>
                  {hint !== null && (
                    <span className="text-xs leading-5 text-muted-foreground">
                      {t(hint)}
                    </span>
                  )}
                </span>
              </Label>
            );
          })}
        </RadioGroup>
        {failed ? (
          <p
            id={hintId}
            role="alert"
            className="text-xs leading-4 text-destructive"
          >
            {t('saveFailed')}
          </p>
        ) : (
          <p id={hintId} className="text-xs leading-4 text-muted-foreground">
            {t('appliesEverywhere')}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * AP-03: in a browser tab on iPhone or iPad push reaches only the installed app, so the section says how to install
 * it. It cannot be hidden; the Share icon is hidden from screen readers, the word next to it names it.
 */
function AppleHint() {
  const t = useTranslations('account.notifications.appleHint');
  return (
    <>
      <p className="text-sm leading-5">{t('lead')}</p>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm leading-5">
        <li>
          {t.rich('share', {
            icon: () => (
              <Share aria-hidden className="inline size-4 align-text-bottom" />
            ),
          })}
        </li>
        {APPLE_STEPS.map((step) => (
          <li key={step}>{t(step)}</li>
        ))}
      </ol>
    </>
  );
}
