'use client';

import { parseShellRoute } from '@overture-os/client';
import { CancelledDocumentEdits } from '../../documents/cancelled-edits';
import { useAppPath } from '../../app-platform';
import { useShellServices } from '../../lib/shell/shell-services';

/**
 * The notices of cancelled edits of documents. They stand in the shell, not in the document's view, so an edit can be
 * brought back while another tab is selected or the panel is hidden; leaving the conversation or the document's page drops the edits.
 */
export function CancelledEdits() {
  const route = parseShellRoute(useAppPath());
  const place =
    route.kind === 'chat'
      ? route.threadId
      : route.kind === 'project'
        ? route.projectId
        : route.kind === 'document'
          ? route.documentId
          : undefined;
  const { editDrafts } = useShellServices();
  return <CancelledDocumentEdits editDrafts={editDrafts} place={place} />;
}
