import preview from '#.storybook/preview';

import { CliName } from '@ui/shared/cli-name';

const meta = preview.meta({
  component: CliName,
  args: { executor: 'codex' },
});

export const Codex = meta.story();
export const ClaudeCode = meta.story({ args: { executor: 'claude_code' } });
