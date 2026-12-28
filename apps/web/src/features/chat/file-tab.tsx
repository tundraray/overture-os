'use client';
import { ConversationFileTab } from '@overture-os/ui';
import type { PanelTab } from '@overture-os/client';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFileDownload } from '@/features/chat/open-file';
import { FileView } from './file-view';

export function FileTab(props: {
  tab: Extract<PanelTab, { kind: 'file' }>;
  onClose: () => void;
}) {
  const { apiClient } = useShellServices();
  return (
    <ConversationFileTab
      {...props}
      api={apiClient}
      download={useFileDownload()}
      renderView={(view) => <FileView {...view} />}
    />
  );
}
