import { canTrain, pinActivation } from './training-rules';

// who may train an agent and switch on its training's version.
// Catches: an author without the right, or a holder of the right to train any agent on a private agent, let through.
describe('canTrain', () => {
  it.each([
    [
      'the author with trainOwn',
      { trainOwn: true, trainAny: false },
      { isAuthor: true, inPanel: false },
      true,
    ],
    [
      'the author without it',
      { trainOwn: false, trainAny: false },
      { isAuthor: true, inPanel: false },
      false,
    ],
    [
      'trainAny on an agent in the panel',
      { trainOwn: false, trainAny: true },
      { isAuthor: false, inPanel: true },
      true,
    ],
    [
      'trainAny on an unshared private agent',
      { trainOwn: false, trainAny: true },
      { isAuthor: false, inPanel: false },
      false,
    ],
  ] as const)('%s', (_, rights, agent, allowed) => {
    expect(canTrain(rights, agent)).toBe(allowed);
  });
});

// What an activation does with each preloaded skill of the version.
// Catches: another user's draft switched on, an unavailable skill let through, an own draft of an earlier training refused.
describe('pinActivation', () => {
  it.each([
    [
      "a draft a starter's training wrote",
      'me',
      't-1',
      true,
      false,
      'activate',
    ],
    ["another user's draft", 'other', 't-2', true, false, 'unavailable'],
    [
      'a new version a training wrote of an attachable skill',
      'other',
      't-1',
      false,
      true,
      'keep',
    ],
    [
      'a deleted or unavailable skill',
      'other',
      null,
      false,
      false,
      'unavailable',
    ],
  ] as const)('%s', (_, ownerId, trainingId, draft, attachable, outcome) => {
    expect(
      pinActivation({
        starterId: 'me',
        skill: { ownerId, trainingId, draft },
        attachable,
      }),
    ).toBe(outcome);
  });
});
