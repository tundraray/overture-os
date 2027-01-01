import type { AgentVersion } from '@overture-os/contracts';

/**
 * What a run is started on: the immutable version, the run's name, the team member of a deep agent's version a subagent
 * run is, and the model the start chose by the model chain. The task input keeps the version by id; the agent reads the
 * version once, when its object is made.
 */
export interface RunStart {
  readonly version: AgentVersion;
  /** The agent's name, the team member's, or the name a call gave a temporary agent. */
  readonly name: string;
  /** The team member of a deep agent's version; `null` — the version's agent itself. */
  readonly subagent: string | null;
  readonly model: string;
}
