'use client';

import dynamic from 'next/dynamic';

import { parseShellRoute } from '@overture-os/client';
import {
  hasSectionScreen,
  orOnFailure,
  PageLoadError,
  SectionScreen,
  WidePageLoading,
} from '@overture-os/ui';

/*
 * The admin panel is its own chunk, loaded on the first visit, so a conversation opens without its code. The loading
 * state stands in the column of the screen it waits for; a failed load shows its error there too.
 */
const AdminGate = dynamic(
  () =>
    orOnFailure(
      import('@/features/admin/admin-gate').then((m) => m.AdminGate),
      PageLoadError,
    ),
  { loading: WidePageLoading },
);

/** The section's screen by its path: the shared one, else this app's own. `/admin/…` — the panel behind `AdminGate`. */
export function WebSectionScreen({ path }: { path: string }) {
  const route = parseShellRoute(path);

  if (hasSectionScreen(path)) return <SectionScreen path={path} />;
  if (route.kind === 'admin') return <AdminGate route={route} />;

  return null;
}
