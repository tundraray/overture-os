import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import {
  done,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  TRACKER_REPORT_TOOL,
  TrackerReportArgsSchema,
  type TrackerReportArgs,
} from '@overture-os/contracts';

import { TrackerService } from './tracker.service';

/** What the model reads of the tool (told apart from the tools of an MCP server `tracker`). */
const DESCRIPTION = [
  "Report on the user's tracker task this conversation was opened for: it writes to that task only, no other.",
  'Pass a comment on how the work goes, a status, or both.',
  'Status in_review when the work is done; needs_decision when the user must decide something.',
  'When you started an agent for the task, carry its result over to the task with this call.',
].join('\n');

const REPORTED_TEXT = 'Written on the task.';
const DELETED_TEXT =
  'The user deleted the task of this conversation, so nothing was written.';
const CLOSED_TEXT =
  'The user has closed the task, so its status was not changed.';

/**
 * `tracker_report`: declared only by the chat of a conversation a delegation opened, `in_commit` — its rows commit with
 * its `tool_result` in the step's commit, so a step repeated after a restart writes once. The task comes from the link
 * of the caller's conversation. The log carries the status and the comment's length, never its text.
 */
@Injectable()
export class TrackerReportTool implements OnModuleInit {
  private readonly logger: Logger;

  private readonly tool: InCommitAgentTool<TrackerReportArgs> = {
    name: TRACKER_REPORT_TOOL,
    description: DESCRIPTION,
    argsSchema: TrackerReportArgsSchema,
    mode: 'in_commit',
    loggedArgs: ({ status, comment }) => ({
      status,
      commentLength: comment?.length,
    }),
    execute: async ({ args, caller, callId }) => {
      const { outcome, taskId } = await this.tracker.report(
        caller.rootId,
        args,
      );
      // The runner's record of the call has neither the task nor which of the two refusals it was.
      this.logger.info('tracker report', {
        agentId: caller.agentId,
        callId,
        taskId,
        outcome,
      });
      if (outcome === 'reported') return done(REPORTED_TEXT);
      if (outcome === 'task_deleted') return refused(DELETED_TEXT);
      return refused(
        args.comment === undefined
          ? CLOSED_TEXT
          : `${CLOSED_TEXT} The comment was written.`,
      );
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly tracker: TrackerService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'tracker.report' });
  }

  onModuleInit(): void {
    this.registry.register(this.tool);
  }
}
