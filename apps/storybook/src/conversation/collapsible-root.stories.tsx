import preview from '#.storybook/preview';

import { buttonVariants } from '@ui/elements/button';
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from '@ui/elements/collapsible-root';

const meta = preview.meta({
  title: 'Blocks/Agent steps/Collapsible root',
  component: CollapsibleRoot,
  args: {
    children: (
      <>
        <CollapsibleTrigger
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          Details
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p className="pt-2">The payment gateway answered in 31 seconds.</p>
        </CollapsibleContent>
      </>
    ),
  },
  parameters: {
    docs: {
      description: {
        component:
          'The unstyled base of everything that opens in place. The trigger is a button with `aria-expanded`; Enter and Space toggle it.',
      },
    },
  },
});

export const Closed = meta.story();
export const Open = meta.story({ args: { defaultOpen: true } });
export const Disabled = meta.story({ args: { disabled: true } });
