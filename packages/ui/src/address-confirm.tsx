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
