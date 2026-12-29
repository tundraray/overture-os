'use client';

import { Suspense, type ReactNode } from 'react';
import { LoginFrame, pageTitle, useDocumentTitle } from '@overture-os/ui';
import { useTranslations } from 'next-intl';

export function LoginLayout({
  heading,
  children,
}: {
  heading: 'heading' | 'desktop.heading';
  children: ReactNode;
}) {
  const t = useTranslations('login');
  useDocumentTitle(pageTitle(t('title')));
  return (
    <LoginFrame className="min-h-svh" heading={t(heading)}>
      {/* The query is request data: with cacheComponents it is read inside a Suspense boundary. */}
      <Suspense fallback={null}>{children}</Suspense>
    </LoginFrame>
  );
}
