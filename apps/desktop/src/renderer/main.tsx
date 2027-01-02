import { ArrowUpRight } from 'lucide-react';
import { ThemeProvider } from 'next-themes';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import { toast } from 'sonner';
import { IntlProvider, useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { effectiveTheme, pathOf, threadIdOf } from '@overture-os/client';
import {
  APP_NAME,
  Button,
  DialogCloseLabel,
  formats,
  LoginFrame,
  Toaster,
  TooltipProvider,
  uiMessages,
  WaitLine,
  worksOffline,
} from '@overture-os/ui';

import type { DesktopSession } from '../shared/desktop';

import { DesktopShell } from './desktop-shell';
import { logger } from './logger';
import { useComputerTimeZone } from './time-zone';
import { chooseTheme } from './window-storage';
import {
  closeWorkspace,
  openWorkspace,
  type UserChange,
  type Workspace,
} from './workspace';

import './styles.css';

function SignIn() {
  const t = useTranslations('shell.desktop.signIn');
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState(false);

  async function signIn() {
    setWaiting(true);
    setError(false);

    try {
      await window.desktop.signIn();
    } catch {
      setError(true);
    } finally {
      setWaiting(false);
    }
  }

  return (
    <LoginFrame
      className="h-dvh overflow-y-auto"
      heading={t(waiting ? 'waitingTitle' : 'title')}
    >
      <p role="status" className="text-center text-body text-muted-foreground">
        {t(waiting ? 'waitingHint' : 'hint')}
      </p>
      {error && (
        <p role="alert" className="text-body text-destructive">
          {t('failed')}
        </p>
      )}
      {waiting ? (
        <Button
          variant="outline"
          onClick={() =>
            void window.desktop.cancelSignIn().catch(() => setError(true))
          }
        >
          {t('cancel')}
        </Button>
      ) : (
        <Button onClick={() => void signIn()}>
          {t('submit')} <ArrowUpRight />
        </Button>
      )}
    </LoginFrame>
  );
}

/** Covers the window and every open dialog, and lets nothing under it be used; what is under it stays as it was. */
function BlockingScreen({ children }: { children: ReactNode }) {
  const screen = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = screen.current;
    dialog?.showModal();
    // Esc would close the dialog under this screen, and the shortcuts would act on the workspace.
    const block = (event: KeyboardEvent) => event.stopPropagation();
    window.addEventListener('keydown', block, true);

    return () => {
      window.removeEventListener('keydown', block, true);
      // Closing gives focus back to where it was.
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      ref={screen}
      closedby="none"
      className="size-full max-h-none max-w-none items-center justify-center bg-background outline-none open:flex"
    >
      <WaitLine>{children}</WaitLine>
    </dialog>
  );
}

/** Covers the whole window while none of its tabs holds a conversation that goes on without the server. */
function Reconnecting({
  workspace: { tabs, services },
  children,
}: {
  workspace: Workspace;
  children: ReactNode;
}) {
  const { tabs: opened } = useStore(tabs);
  // Closing a conversation's tab of the panel may leave nothing that works.
  useStore(services.panel, (state) => state.tabs);

  const works = opened.some(({ address }) => {
    const threadId = threadIdOf(pathOf(address));
    return threadId !== undefined && worksOffline(services, threadId);
  });

  return works ? null : <BlockingScreen>{children}</BlockingScreen>;
}

function OpenFailed({ retry }: { retry: () => void }) {
  const t = useTranslations('shell.desktop');
  return (
    <main className="grid h-dvh place-content-center gap-4 text-body">
      {t('openFailed')}
      <Button onClick={retry}>{t('retry')}</Button>
    </main>
  );
}

/**
 * The workspace after the main process told of the session. Another employee, or nobody, gets it only once the previous
 * one is closed; the same employee keeps it.
 */
async function nextWorkspace(
  previous: Workspace | null,
  state: Exclude<DesktopSession, { status: 'reconnecting' }>,
): Promise<Workspace | null> {
  const user = state.status === 'signed-in' ? state.user : null;
  if (previous !== null && previous.user.id === user?.id) {
    // The answer may bring a choice made on another device.
    previous.services.currentUser.setState({ user });
    return { ...previous, user };
  }
  if (previous !== null) {
    await closeWorkspace(previous, {
      expired: state.status === 'signed-out' && state.expired,
    }).catch((error: unknown) =>
      logger.error('session not closed in order', { error }),
    );
  }
  if (user === null) return null;

  // Late notices of the previous employee's requests.
  toast.dismiss();
  return openWorkspace(user);
}

function App() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const current = useRef(workspace);
  const user = workspace?.user ?? null;
  const timeZone = useComputerTimeZone();

  const show = useCallback((next: Workspace | null) => {
    current.current = next;
    setWorkspace(next);
  }, []);

  const changeUser = useCallback(
    (change: UserChange) => {
      const open = current.current;
      if (open !== null) show({ ...open, user: { ...open.user, ...change } });
    },
    [show],
  );

  const [status, setStatus] = useState<
    'checking' | 'reconnecting' | 'ready' | 'failed'
  >('checking');

  /** The session event brings the answer; only a failure is told here. */
  const open = useCallback(() => {
    setStatus('checking');

    void window.desktop
      .currentUser()
      .catch(() =>
        setStatus((previous) =>
          previous === 'checking' ? 'failed' : previous,
        ),
      );
  }, []);

  useEffect(() => {
    const unsubscribe = window.desktop.onSession((state) => {
      if (state.status === 'reconnecting') {
        setStatus('reconnecting');
        return;
      }

      void nextWorkspace(current.current, state).then((next) => {
        show(next);
        setStatus('ready');
      });
    });

    open();
    return unsubscribe;
  }, [open, show]);

  useEffect(() => {
    document.documentElement.lang = user?.language ?? 'en';

    // Until the server answers and after an expired session the window keeps the saved theme.
    if (user === null) {
      document.title = APP_NAME;
    }
    // The closed shell has let the title go; its last page is not for whoever signs in next.
    else {
      chooseTheme(effectiveTheme(user));
    }
  }, [user]);

  const connected = status === 'ready';
  const locale = user?.language ?? 'en';
  const messages = uiMessages[locale];
  return (
    <ThemeProvider
      // Another employee's mode is read from the storage anew.
      key={user?.id}
      attribute="class"
      defaultTheme="system"
      enableSystem
      enableColorScheme
      disableTransitionOnChange
      // An inert type: React runs no script it renders in the browser, and the content policy forbids one.
      scriptProps={{ type: 'text/plain' }}
    >
      <IntlProvider
        locale={locale}
        messages={messages}
        formats={formats}
        timeZone={timeZone}
      >
        <DialogCloseLabel value={messages.common.close}>
          <TooltipProvider>
            {workspace && (
              <>
                <DesktopShell
                  key={workspace.user.id}
                  tabs={workspace.tabs}
                  services={workspace.services}
                  changeUser={changeUser}
                  waitsForServer={status === 'reconnecting'}
                />
                <Toaster />
              </>
            )}
          </TooltipProvider>
          {connected && !user && <SignIn />}
          {status === 'failed' && <OpenFailed retry={open} />}
          {status === 'checking' && (
            <BlockingScreen>{messages.shell.desktop.opening}</BlockingScreen>
          )}
          {status === 'reconnecting' && !workspace && (
            <BlockingScreen>{messages.shell.connectionLost}</BlockingScreen>
          )}
          {status === 'reconnecting' && workspace && (
            <Reconnecting workspace={workspace}>
              {messages.shell.connectionLost}
            </Reconnecting>
          )}
        </DialogCloseLabel>
      </IntlProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
