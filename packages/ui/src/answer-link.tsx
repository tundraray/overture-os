'use client';

import {
  createContext,
  useContext,
  type ComponentProps,
  type MouseEvent,
} from 'react';
import { linkProps, type LinkPolicy } from './markdown-policy';

/** Desktop dispatches links through its tab model and main process. Web follows the anchor. */
export const AnswerLinkContext = createContext<
  ((href: string) => void | Promise<void>) | null
>(null);

export function AnswerLink({
  policy,
  onClick,
  ...props
}: ComponentProps<'a'> & { policy: Exclude<LinkPolicy, { kind: 'unsafe' }> }) {
  const open = useContext(AnswerLinkContext);
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (!open || event.defaultPrevented) return;
    event.preventDefault();
    if (policy.kind === 'fragment') {
      const body = event.currentTarget.closest('.aui-md');
      const id = policy.href.slice(1);
      const target = id ? body?.querySelector('#' + CSS.escape(id)) : body;
      target?.scrollIntoView({ block: 'center' });
    } else {
      void open(policy.href);
    }
  }
  return (
    <a
      {...props}
      {...linkProps(policy)}
      onClick={follow}
      onAuxClick={(event) => {
        if (open && event.button === 1) follow(event);
      }}
    />
  );
}
