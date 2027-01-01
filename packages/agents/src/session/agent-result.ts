import { z } from 'zod';

import { DocumentRefSchema } from '@overture-os/contracts';

/**
 * The `complete` result of an agent: its last answer and, for a deep agent, its report document; `null` for
 * every other agent.
 */
export const AgentResultSchema = z.object({
  report: z.string(),
  document: DocumentRefSchema.nullable(),
});

/** The report of a completed agent task, from its result. */
export function reportOf(result: unknown): string {
  return AgentResultSchema.parse(result).report;
}
