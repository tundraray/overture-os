'use client';
import { DocumentLeaveDialog } from '@overture-os/ui';
import { useShellServices } from '@/lib/shell/shell-services';
export function LeaveGuardDialog() {
  const { leaveGuard } = useShellServices();
  return <DocumentLeaveDialog leaveGuard={leaveGuard} />;
}
