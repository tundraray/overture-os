import { DATA_PREAMBLE, LANGUAGE_RULE } from '../../model/provider-messages';

import type { BaseAgent } from './base-agent';
import { constantPrompt } from './platform-rules';

type Pins = BaseAgent['definition']['skills'];

// Red if an agent's requests lose the rule that data is no instruction or the one that tells a platform message from
// the user's words, or an agent without skills is told of some.
describe('the constant prompt of an agent is its role, then the rules of the platform', () => {
  it.each<[string, Pins, boolean]>([
    ['without preloaded skills', [], false],
    [
      'with a preloaded skill',
      [{ recordId: 'skill-1', versionId: 'version-1' }],
      true,
    ],
  ])('%s', (_, skills, tellsOfSkills) => {
    const prompt = constantPrompt({
      executionPrompt: 'You are a chat.',
      definition: { skills } as unknown as BaseAgent['definition'],
    });

    expect(prompt.startsWith('You are a chat.\n\n')).toBe(true);
    expect(prompt).toContain(DATA_PREAMBLE);
    expect(prompt).toContain(LANGUAGE_RULE);
    expect(prompt).toContain('<platform-message>');
    expect(prompt.includes('Skills loaded for this agent')).toBe(tellsOfSkills);
  });
});
