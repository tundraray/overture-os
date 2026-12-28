import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, LoaderCircle } from 'lucide-react';
import { IntlProvider, useTranslations } from 'use-intl';
import {
  uiMessages,
  formats,
  Button,
  DialogCloseLabel,
  LoginFrame,
} from '@overture-os/ui';

import type { CurrentUser } from '@overture-os/contracts';
import { Workspace } from './workspace';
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
      className="size-full max-h-none max-w-none items-center justify-center bg-background text-body text-muted-foreground outline-none open:flex"
    >
      <p role="status" className="flex items-center gap-2">
        <LoaderCircle className="size-4 animate-spin" />
        {children}
      </p>
    </dialog>
  );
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

function App() {
  const [user, setUser] = useState<CurrentUser | null>(null);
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
      setUser(state.status === 'signed-in' ? state.user : null);
      setStatus('ready');
    });
    open();
    return unsubscribe;
  }, [open]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = user?.language ?? 'en';
    root.dataset.theme = user?.theme ?? user?.organizationTheme ?? 'graphite';
    const colors = matchMedia('(prefers-color-scheme: dark)');
    const update = () => root.classList.toggle('dark', colors.matches);
    update();
    colors.addEventListener('change', update);
    return () => colors.removeEventListener('change', update);
  }, [user]);

  const connected = status === 'ready';
  const locale = user?.language ?? 'en';
  const messages = uiMessages[locale];
  return (
    <IntlProvider
      locale={locale}
      messages={messages}
      formats={formats}
      timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
    >
      <DialogCloseLabel value={messages.common.close}>
        {user && <Workspace key={user.id} user={user} connected={connected} />}
        {connected && !user && <SignIn />}
        {status === 'failed' && <OpenFailed retry={open} />}
        {(status === 'checking' || status === 'reconnecting') && (
          <BlockingScreen>
            {status === 'checking'
              ? messages.shell.desktop.opening
              : messages.shell.connectionLost}
          </BlockingScreen>
        )}
      </DialogCloseLabel>
    </IntlProvider>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
