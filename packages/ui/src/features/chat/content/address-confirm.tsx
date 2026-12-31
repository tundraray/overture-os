'use client';

import type { RefObject } from 'react';
import { useTranslations } from 'use-intl';

import type { OfferedAddress } from '../../../address-confirm';
import { useAppPlatform } from '../../../app-platform';
import { ConfirmDialog } from '../../../confirm-dialog';
import { FormError } from '../../../form-feedback';

/**
 * «Подтверждение адреса» (inline-visualization.md): the whole address an isolated page asked to open, opened only
 * after the user confirms it. Closed while `address` is null.
 */
export function AddressConfirmDialog({
  address,
  onClose,
  title,
  source,
  returnFocus,
}: {
  address: OfferedAddress | null;
  onClose: () => void;
  title: string;
  /** The page that offered the address, as the log names it. */
  source: 'mcp-app' | 'inline-vis';
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { openExternal, logger } = useAppPlatform();
  const t = useTranslations('chat.inlineVis');
  const tChat = useTranslations('chat');
  return (
    <ConfirmDialog
      open={address !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      body={t('confirmText')}
      address={address?.href}
      confirmLabel={t('open')}
      confirmVariant="default"
      returnFocus={returnFocus}
      renderError={() => <FormError>{tChat('linkOpenFailed')}</FormError>}
      // Synchronous up to here: the new tab opens in the click and the browser does not block it.
      onConfirm={async () => {
        if (address === null) return;

        await openExternal(address);

        logger.info(`${source}: address opened`, {
          kind: address.kind,
          host: new URL(address.href, window.location.href).host,
        });
      }}
    />
  );
}
