import preview from '#.storybook/preview';

import { AgentScriptChange } from '@ui/features/library/agent-script-change';

import { SCRIPTS } from './data';

const [before, other] = [SCRIPTS[0]!, SCRIPTS[1]!];

const meta = preview.meta({
  title: 'Blocks/Library/Agent script change',
  component: AgentScriptChange,
  args: {
    heading: 'h3',
    before,
    after: {
      ...before,
      code: before.code.replace('status:5xx', 'status:5xx OR status:timeout'),
    },
  },
  parameters: {
    docs: {
      description: {
        component:
          'A script in the result of a training or of a check, marked new, changed or removed. Each changed schema and the code stand as "Before" and "After" one under the other; an unchanged part is not shown. No actions. The part headings sit one level under the heading the change stands under.',
      },
    },
  },
});

export const Changed = meta.story();

export const Added = meta.story({ args: { before: null, after: other } });

export const Removed = meta.story({ args: { before: other, after: null } });

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
