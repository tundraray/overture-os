import type { Logger } from '@overture-os/common';
import { READ_RUN_TOOL } from '@overture-os/contracts';
import type { SettingsRepository } from '@overture-os/db';
import { z } from 'zod';

import { agentTaskInputOf } from '../session/sessions';
import type { OutsideAgentTool, ToolRunResult } from '../tools/tool';
import {
  type PastRunDeps,
  pastRunTree,
  readPastRun,
  storedAnswer,
} from '../training/past-run';

const RunArgsSchema = z.object({
  run: z.uuid().describe('The id of a run, as your task lists it'),
});
type RunArgs = z.infer<typeof RunArgsSchema>;

const NO_SUCH_RUN: ToolRunResult = {
  kind: 'refused',
  reason: 'invalid_arguments',
  text: 'no such run in this review',
};

/**
 * `read_run` of the nightly review (daily-learning KD-7, Contract Definitions): one run of the review's own list,
 * the list its start wrote into its task input — never a run the model names otherwise. The value is the trainer's
 * read of a past run (`readPastRun`), masked and stored, a wrapper to the model when it is long; the log names the
 * ids and the length only.
 */
export function createReadRunTool(
  deps: PastRunDeps & {
    readonly settingsRows: Pick<SettingsRepository, 'read'>;
    readonly maskSecrets: (text: string) => string;
    readonly logger: Logger;
  },
): OutsideAgentTool<RunArgs> {
  const logger = deps.logger.child({ service: 'agents.read-run' });
  return {
    name: READ_RUN_TOOL,
    description:
      "Read one run of your task's list by its id: the task, how it ended, the short answer or the error, the tool calls of the run and its subagents with their outcomes, the user's messages after its answer and the documents of its notepad.",
    argsSchema: RunArgsSchema,
    mode: 'outside',
    readOnly: true,
    async execute({ args, caller, callId }) {
      const task = await deps.tasks.get(caller.agentId, caller.ownerId);
      const runs = agentTaskInputOf(task.input).memoryReview?.runs ?? [];
      const result = runs.includes(args.run)
        ? await storedAnswer(
            deps,
            callId,
            await readPastRun(deps, await pastRunTree(deps, args.run)),
          )
        : NO_SUCH_RUN;
      logger.info('review run read', {
        reviewId: caller.agentId,
        ownerId: caller.ownerId,
        callId,
        run: args.run,
        outcome: result.kind === 'done' ? result.outcome : result.reason,
        chars:
          result.kind === 'done'
            ? (result.stored?.text ?? result.text).length
            : 0,
      });
      return result;
    },
  };
}
