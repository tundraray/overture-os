'use client';
import { DocumentLeaveDialog } from '../../documents/leave-dialog';
import { useShellServices } from '../../lib/shell/shell-services';
export function LeaveGuardDialog() {
  const { leaveGuard } = useShellServices();
  return <DocumentLeaveDialog leaveGuard={leaveGuard} />;
}
