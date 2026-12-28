'use client';

import type { ComponentProps } from 'react';
import {
  AddressConfirmDialog as SharedDialog,
  openBrowserAddress,
  type OfferedAddress,
} from '@overture-os/ui';
import { logger } from '@/lib/logger';

export { offeredAddressOf, type OfferedAddress } from '@overture-os/ui';

export function followAddress(
  address: OfferedAddress,
  source: 'mcp-app' | 'inline-vis',
) {
  openBrowserAddress(address);
  logger.info(`${source}: address opened`, {
    kind: address.kind,
    host: new URL(address.href, window.location.href).host,
  });
}

export function AddressConfirmDialog({
  source,
  ...props
}: Omit<ComponentProps<typeof SharedDialog>, 'openAddress'> & {
  source: 'mcp-app';
}) {
  return (
    <SharedDialog
      {...props}
      openAddress={(address) => followAddress(address, source)}
    />
  );
}
