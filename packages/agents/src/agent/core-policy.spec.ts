import { withCoreAgentPolicy } from './core-policy';

describe('the core working policy', () => {
  it('keeps the role verbatim after the stable defaults', () => {
    const role = 'Follow this role. Return the required JSON.';
    const prompt = withCoreAgentPolicy(role);
    expect(prompt).toContain('Core working policy');
    expect(prompt).toContain(
      'follow the specific role, task and output protocol',
    );
    expect(prompt.endsWith(`\n\n${role}`)).toBe(true);
    expect(prompt.split(role)).toHaveLength(2);
  });

  it('has a stable prefix across roles', () => {
    const first = withCoreAgentPolicy('Research role');
    const second = withCoreAgentPolicy('Chat role');
    expect(first.slice(0, -'Research role'.length)).toBe(
      second.slice(0, -'Chat role'.length),
    );
  });
});
