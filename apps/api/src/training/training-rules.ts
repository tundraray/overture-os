/**
 * Who may train an agent and switch on its training's version:
 * its author — for a plugin's agent the one who leads the plugin — with the right to train own
 * agents; a holder of the right to train any agent when the agent is in the panel — a built-in agent or a
 * plugin's agent. The admin right alone is no training right.
 */
export function canTrain(
  rights: { readonly trainOwn: boolean; readonly trainAny: boolean },
  agent: { readonly isAuthor: boolean; readonly inPanel: boolean },
): boolean {
  return (
    (agent.isAuthor && rights.trainOwn) || (agent.inPanel && rights.trainAny)
  );
}

/**
 * What an activation does with one skill pair of the version: a draft record a training of the same starter wrote is
 * switched on at the pinned version; any other record stays as it is when the starter may attach it to this agent,
 * otherwise the activation is refused.
 */
export function pinActivation(facts: {
  readonly starterId: string;
  /** The pinned version: its record's owner, the training that wrote it and whether its record has no active version. */
  readonly skill: {
    readonly ownerId: string | null;
    readonly trainingId: string | null;
    readonly draft: boolean;
  };
  /** The record is among the skills the starter may attach to this agent. */
  readonly attachable: boolean;
}): 'activate' | 'keep' | 'unavailable' {
  const { ownerId, trainingId, draft } = facts.skill;
  if (draft && trainingId !== null && ownerId === facts.starterId) {
    return 'activate';
  }

  return facts.attachable ? 'keep' : 'unavailable';
}
