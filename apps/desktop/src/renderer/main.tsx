import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, LoaderCircle } from 'lucide-react';
import { IntlProvider } from 'use-intl';
import { uiMessages, formats, Button, LoginFrame } from '@overture-os/ui';

import type { CurrentUser } from '@overture-os/contracts';
import { Workspace } from './workspace';
import './styles.css';

function SignIn() {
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
      heading={waiting ? 'Check your browser' : 'Sign in to your workspace'}
    >
      <p role="status" className="text-center text-body text-muted-foreground">
        {waiting
          ? 'Confirm your account in the browser to open your chats here.'
          : 'Continue with your company account in your default browser.'}
      </p>
      {error && (
        <p role="alert" className="text-body text-destructive">
          Sign-in failed. Try again.
        </p>
      )}
      {waiting ? (
        <Button
          variant="outline"
          onClick={() =>
            void window.desktop.cancelSignIn().catch(() => setError(true))
          }
        >
          Cancel
        </Button>
      ) : (
        <Button onClick={() => void signIn()}>
          Sign in with browser <ArrowUpRight />
        </Button>
      )}
    </LoginFrame>
  );
}

function App() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<
    'checking' | 'reconnecting' | 'ready' | 'failed'
  >('checking');
  useEffect(() => {
    const unsubscribe = window.desktop.onSession((state) => {
      if (state.status === 'reconnecting') {
        setStatus('reconnecting');
        return;
      }
      setUser(state.status === 'signed-in' ? state.user : null);
      setStatus('ready');
    });
    void window.desktop
      .currentUser()
      .catch(() =>
        setStatus((previous) =>
          previous === 'checking' ? 'failed' : previous,
        ),
      );
    return unsubscribe;
  }, []);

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

  if (status === 'failed')
    return (
      <main className="grid h-dvh place-content-center gap-4 text-body">
        Could not open your workspace.
        <Button onClick={() => location.reload()}>Try again</Button>
      </main>
    );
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
      {user && (
        <div inert={!connected} hidden={!connected}>
          <Workspace key={user.id} user={user} connected={connected} />
        </div>
      )}
      {connected ? (
        !user && <SignIn />
      ) : (
        <div
          role="status"
          className="flex h-dvh items-center justify-center gap-2 text-body text-muted-foreground"
        >
          <LoaderCircle className="size-4 animate-spin" />
          {status === 'checking'
            ? 'Opening workspace…'
            : messages.shell.connectionLost}
        </div>
      )}
    </IntlProvider>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
