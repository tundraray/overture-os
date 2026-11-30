import { loggedArgsOf } from './tool-registry';

// Security review: a call to a tool the agent's list does not hold must not put its raw arguments in the log.
it('the logged arguments of a tool outside the list are its keys only', () => {
  expect(
    loggedArgsOf([], {
      name: 'create_record',
      args: { kind: 'agent', prompt: 'the whole record' },
    }),
  ).toStrictEqual({ keys: ['kind', 'prompt'] });
});
