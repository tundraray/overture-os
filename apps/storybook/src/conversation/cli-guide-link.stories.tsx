import preview from '#.storybook/preview';

import { GuideLink } from '@ui/elements/cli-guide-link';

const meta = preview.meta({
  component: GuideLink,
  args: { executor: 'codex' },
});

export const Codex = meta.story();
export const ClaudeCode = meta.story({ args: { executor: 'claude_code' } });
