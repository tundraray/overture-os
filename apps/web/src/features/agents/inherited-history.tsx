import { InheritedHistory as SharedHistory } from '@overture-os/ui';
import { useShellServices } from '@/lib/shell/shell-services';
import { logger } from '@/lib/logger';
import { describeApiError } from '@/lib/api/api-request';
export function InheritedHistory({ agentId }: { agentId: string }) {
  const { apiClient } = useShellServices();
  return (
    <SharedHistory
      agentId={agentId}
      apiClient={apiClient}
      onError={(error) =>
        logger.warn('inherited history read failed', {
          ...describeApiError(error),
          agentId,
        })
      }
    />
  );
}
