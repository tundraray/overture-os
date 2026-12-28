'use client';

import { CancelledDocumentEdits } from '@overture-os/ui';
import { usePathname } from 'next/navigation';
import { parseShellRoute } from '@/lib/shell-route';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * The notices of cancelled edits of documents. They stand in the shell, not in the document's view, so an edit can be
 * brought back while another tab is selected or the panel is hidden; leaving the conversation or the document's page drops the edits.
 */
export function CancelledEdits() {
  const route = parseShellRoute(usePathname());
  const place =
    route.kind === 'chat'
      ? route.threadId
      : route.kind === 'document'
        ? route.documentId
        : undefined;
  const { editDrafts } = useShellServices();
  return <CancelledDocumentEdits editDrafts={editDrafts} place={place} />;
}
