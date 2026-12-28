'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AGENTS_CONNECT_CONFIRMATION,
  McpConnectCardSchema,
} from '@overture-os/contracts';
import { DesktopMcpReturnSchema, mcpConnectUrl } from '@overture-os/client';
import { threadsApiClient } from '@/features/chat/threads-api-client';
import { isApiRequestError } from '@/lib/api/api-request';
import { loginPath } from '@/features/auth/login-reason';
import {
  desktopConnectResult,
  readDesktopConnect,
  rememberDesktopConnect,
} from '@/features/account/desktop-connect';

export default function DesktopConnectPage() {
  const t = useTranslations();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    let active = true;
    async function start() {
      const parsed = DesktopMcpReturnSchema.safeParse(
        params.size
          ? { ...Object.fromEntries(params), port: Number(params.get('port')) }
          : readDesktopConnect(),
      );
      if (!parsed.success) {
        setFailed(true);
        return;
      }
      const request = parsed.data;
      try {
        rememberDesktopConnect(request);
        const view = await threadsApiClient.getConversation(
          request.threadId,
          {},
        );
        if (!active) return;
        const card = view.decisions.find(
          (row) =>
            row.decisionId === request.decisionId &&
            row.kind === AGENTS_CONNECT_CONFIRMATION &&
            row.status === 'open',
        );
        const content = McpConnectCardSchema.safeParse(card?.content);
        if (
          !content.success ||
          content.data.server !== request.server ||
          content.data.mode !== 'oauth'
        ) {
          window.location.replace(desktopConnectResult(request, 'failed'));
          return;
        }
        window.location.replace(
          mcpConnectUrl(request.server, request.decisionId),
        );
      } catch (error) {
        if (!active) return;
        if (isApiRequestError(error) && error.status === 401) {
          window.location.replace(
            loginPath({
              next: window.location.pathname,
            }),
          );
        } else window.location.replace(desktopConnectResult(request, 'failed'));
      }
    }
    void start();
    return () => {
      active = false;
    };
  }, []);
  return (
    <main className="grid min-h-svh place-items-center">
      <p role="status">
        {t(
          failed
            ? 'account.connections.connectFailedUnknown'
            : 'login.desktop.loading',
        )}
      </p>
    </main>
  );
}
