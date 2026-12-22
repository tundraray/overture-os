import { parseAgentsConfig } from './config';

// Runtime settings (design-agents.md): a wrong setting stops the start, naming the variable.

it('refuses AGENT_MAX_DEPTH=0', () => {
  expect(() => parseAgentsConfig({ AGENT_MAX_DEPTH: '0' })).toThrow(
    /AGENT_MAX_DEPTH/,
  );
});
