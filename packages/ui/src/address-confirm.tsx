'use client';

import type { RefObject } from 'react';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from './confirm-dialog';
import { FormError } from './form-feedback';
import { linkPolicy, type LinkPolicy } from './markdown-policy';

/** An address an isolated page offers that a link of the same kind in the reply would open (inline-vis KD-9). */
export type OfferedAddress = Extract<LinkPolicy, { kind: 'new-tab' | 'mail' }>;

/** The address `href` names when a reply's link would open it; null for an unsafe address or an anchor. */
export function offeredAddressOf(href: string): OfferedAddress | null {
  const policy = linkPolicy(href);
  return policy.kind === 'new-tab' || policy.kind === 'mail' ? policy : null;
}

/** Opens the address exactly as the reply's link of that kind: a new tab without `opener`, or the mail client. */
export function openBrowserAddress(address: OfferedAddress): void {
  const link = document.createElement('a');
  link.href = address.href;
  if (address.kind === 'new-tab') {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  link.click();
}

/**
 * «Подтверждение адреса» (inline-visualization.md): the whole address an isolated page asked to open, opened only
 * after the user confirms it. Closed while `address` is null.
 */
export function AddressConfirmDialog({
  address,
  onClose,
  title,
  openAddress,
  returnFocus,
}: {
  address: OfferedAddress | null;
  onClose: () => void;
  title: string;
  openAddress: (address: OfferedAddress) => Promise<void> | void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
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
        if (address !== null) await openAddress(address);
      }}
    />
  );
}
