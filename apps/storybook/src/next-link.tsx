import type { ComponentProps } from 'react';
import { action } from 'storybook/actions';

const navigate = action('next/link');

type StoryLinkProps = Omit<ComponentProps<'a'>, 'href'> & {
  href: string;
  onNavigate?: (event: { preventDefault: () => void }) => void;
};

/**
 * `next/link` that navigates nowhere: a click asks `onNavigate` as Next's own does, then writes the address to the
 * Actions panel. The framework's mock prevents the default before `onClick` and knows no `onNavigate`.
 */
export default function StoryLink({
  href,
  onNavigate,
  onClick,
  ...props
}: StoryLinkProps) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;

        event.preventDefault();
        let stopped = false;
        onNavigate?.({ preventDefault: () => (stopped = true) });
        if (!stopped) navigate(href);
      }}
    />
  );
}
