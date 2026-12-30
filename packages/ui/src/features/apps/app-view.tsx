'use client';

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import { InfoIcon } from 'lucide-react';
import {
  Renderer,
  type OpenUIError,
  type ParseResult,
} from '@openuidev/react-lang';
import { useLogger } from '../../app-platform';
import { consentGate, openedGate } from './app-consent';
import { AppConsentScreen } from './app-consent-screen';
import { appComponentLibrary } from './app-library';
import type { AppRecord } from './app-read';
import { AppSendCard } from './app-send-card';
import { FixNotDrawnButton } from './app-fix';
import { appCallClient } from './app-call-client';
import {
  AppScreenContext,
  type ChatMessage,
  type ToChat,
  type ToField,
} from './app-screen-context';
import { createCallLog } from './call-log';
import { usePluginApp, type OpenPlugin } from './plugin-calls';
import { createSendGate } from './send-gate';
import { useShellServices } from '../../lib/shell/shell-services';

/**
 * The statements the renderer dropped while parsing or drawing, by name: a statement's name, or the component that
 * failed to draw. Query and Mutation failures are the blocks' states, not drops.
 */
function droppedStatements(errors: readonly OpenUIError[]): string[] {
  const names = errors
    .filter(
      (error) =>
        (error.source === 'parser' || error.source === 'runtime') &&
        error.severity !== 'warning',
    )
    .map((error) => error.statementId ?? error.component ?? error.code);
  return [...new Set(names)];
}

/**
 * The app's screen for one version its host opened. A colleague's app without the viewer's consent to the version
 * shows the consent screen in place of its blocks, and its body is not mounted, so no call of the app goes out; the
 * body mounts anew when the consent is saved, with an empty call log.
 */
export function AppView({
  record,
  plugin,
  onUnavailable,
  toChat,
  toField,
}: {
  record: AppRecord;
  /** The shipped plugin the app belongs to; null — a personal app. */
  plugin: OpenPlugin | null;
  onUnavailable: () => void;
  /** Sends a text to the host's conversation; null — none to send to. The screen asks first for a colleague's app. */
  toChat: ToChat | null;
  toField: ToField;
}) {
  const { announcer } = useShellServices();
  const [gate, dispatch] = useReducer(consentGate, record, openedGate);
  const rootRef = useRef<HTMLDivElement>(null);

  const given = (): void => {
    dispatch('given');
    // The focus goes to the app's region, which the host draws around the screen.
    rootRef.current?.closest<HTMLElement>('section[aria-label]')?.focus();
    announcer
      .getState()
      .announce('apps.consent.running', { name: record.name });
  };

  return (
    <div ref={rootRef}>
      {gate.running ? (
        <AppBody
          record={record}
          plugin={plugin}
          onUnavailable={onUnavailable}
          onConsentRequired={() => dispatch('required')}
          toChat={toChat}
          toField={toField}
        />
      ) : (
        <AppConsentScreen record={record} onGiven={given} />
      )}
    </div>
  );
}

/**
 * The app's body: the program drawn by the web's component set, its Query and Mutation calls sent to the app's
 * routes. The program's text is drawn only through the set's components, as text. Each block shows its own state; a
 * call answered that the app is gone calls `onUnavailable`, and the host reads the app again; one answered that the
 * viewer has not consented calls `onConsentRequired`. The owner sees how many statements could not be drawn,
 * with «Fix in chat». A
 * button's message to the conversation goes through the send card first in a colleague's app.
 */
function AppBody({
  record,
  plugin,
  onUnavailable,
  onConsentRequired,
  toChat,
  toField,
}: {
  record: AppRecord;
  plugin: OpenPlugin | null;
  onUnavailable: () => void;
  onConsentRequired: () => void;
  toChat: ToChat | null;
  toField: ToField;
}) {
  const t = useTranslations('apps');
  const { id: appId, name, content, mine } = record;
  const [log] = useState(createCallLog);
  const [sendGate] = useState(() => createSendGate({ mine }));
  const logger = useLogger();
  const pluginApp = usePluginApp(plugin);
  const client = useMemo(
    () =>
      appCallClient({
        appId,
        plugin: pluginApp?.calls ?? null,
        log,
        logger,
      }),
    [appId, pluginApp, log, logger],
  );
  const [program, setProgram] = useState<ParseResult | null>(null);
  const [dropped, setDropped] = useState<string[]>([]);
  const unavailable = useStore(log, (state) => state.unavailable);
  const consentRequired = useStore(log, (state) => state.consentRequired);
  const pending = useStore(sendGate, (state) => state.pending);

  const goneForViewer = useEffectEvent(onUnavailable);
  useEffect(() => {
    if (unavailable) goneForViewer();
  }, [unavailable]);
  const askConsent = useEffectEvent(onConsentRequired);
  useEffect(() => {
    if (consentRequired) askConsent();
  }, [consentRequired]);
  // A waiting message leaves with the screen: its button stops waiting, and nothing is sent.
  useEffect(() => () => sendGate.getState().decline(), [sendGate]);

  const screen = useMemo(
    () => ({
      client,
      log,
      plugin: pluginApp?.screen ?? null,
      program,
      send:
        toChat === null
          ? null
          : (message: ChatMessage) => sendGate.getState().send(message, toChat),
      fix: mine ? { appName: name, toField } : null,
      cardWaiting: pending !== null,
    }),
    [
      client,
      log,
      pluginApp,
      program,
      toChat,
      sendGate,
      mine,
      name,
      toField,
      pending,
    ],
  );
  return (
    <AppScreenContext.Provider value={screen}>
      <Renderer.Root
        response={content.program}
        library={appComponentLibrary}
        toolProvider={client}
        onParseResult={setProgram}
        onError={(errors) => {
          const names = droppedStatements(errors);
          // The renderer reports on every parse; only a new set of dropped statements is logged.
          if (names.join() === dropped.join()) return;
          setDropped(names);
          if (names.length > 0)
            logger.warn('apps: statements not drawn', {
              appId,
              statements: names,
            });
        }}
      >
        <AppContentSlot />
      </Renderer.Root>
      {mine && dropped.length > 0 && (
        <div className="mt-4 flex flex-col items-start gap-2">
          <p className="text-muted-foreground text-caption flex items-start gap-2">
            <InfoIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-words">
              {t('notDrawn', { count: dropped.length })}
            </span>
          </p>
          <FixNotDrawnButton names={dropped} />
        </div>
      )}
      {pending !== null && toChat !== null && (
        // Over the blocks at the bottom edge of the app's area, without moving them.
        <div className="sticky bottom-3 z-20 h-0">
          <div className="absolute inset-x-0 bottom-0">
            <AppSendCard
              key={pending.at}
              record={record}
              pending={pending}
              onConfirm={() => sendGate.getState().confirm(toChat)}
              onDecline={() => sendGate.getState().decline()}
            />
          </div>
        </div>
      )}
    </AppScreenContext.Provider>
  );
}

/**
 * The renderer's content: each block shows its own loading and failure, so the screen is never dimmed, and the
 * renderer's hiding of the whole content on a query error is undone by `app-content`.
 */
export function AppContentSlot() {
  return (
    <Renderer.Content
      className="app-content"
      style={{ opacity: 1, transition: 'none' }}
    />
  );
}
