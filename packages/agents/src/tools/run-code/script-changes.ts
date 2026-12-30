import { Inject, Injectable } from '@nestjs/common';

import { ToolOutcomeSchema } from '@overture-os/contracts';
import {
  CodeCallsRepository,
  type CallKey,
  type CodeCallOfRun,
} from '@overture-os/db';

import { MASK_SECRETS } from '../../agents.tokens';
import { mcpToolName } from '../../mcp/mcp-tool';
import { actionArguments } from '../call-arguments';
import { ToolRegistry } from '../tool-registry';

const { unknown, recorded } = ToolOutcomeSchema.enum;

/** A changing call of the script; an open one of an ended run may have reached its server. */
type ChangingCall = CodeCallOfRun & {
  readonly server: string;
  readonly outcome: string;
};

/** What the model reads after the result of an ended script: the outcome of each external change it made. */
@Injectable()
export class ScriptChanges {
  constructor(
    @Inject(CodeCallsRepository)
    private readonly codeCallRows: Pick<CodeCallsRepository, 'ofRun'>,
    /** Tells which of the tools only read. */
    @Inject(ToolRegistry)
    private readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>,
    /** The logger's redaction by value. */
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
  ) {}

  /** `text` with the list of the run's external changes after it; as it is when the run made none. */
  async after(text: string, run: CallKey): Promise<string> {
    const calls = await this.changesOf(run);
    if (calls.length === 0) return text;
    const list = [
      'External changes of this script:',
      ...calls.map((call) => this.lineOf(call)),
    ].join('\n');
    return text === '' ? list : `${text}\n\n${list}`;
  }

  /** The calls of tools that change data. A tool that is not in the registry any more counts as one. */
  private async changesOf(run: CallKey): Promise<ChangingCall[]> {
    const calls = (await this.codeCallRows.ofRun(run)).flatMap(
      (call): ChangingCall[] =>
        // A reading run may not change anything, a training sends no change, and a tool the script does not have was
        // never called: none is an outcome of the user's work.
        call.server === null ||
        call.outcome === recorded ||
        call.refusalReason === 'changing_in_read_run' ||
        call.refusalReason === 'tool_not_in_definition'
          ? []
          : [
              {
                ...call,
                server: call.server,
                outcome: call.outcome ?? unknown,
              },
            ],
    );
    if (calls.length === 0) return [];
    const tools = await this.registry.declaredMcpTools([
      ...new Set(calls.map(({ server }) => server)),
    ]);
    const reading = new Set(
      tools.flatMap(({ name, mcp }) => (mcp.readOnly ? [name] : [])),
    );
    return calls.filter(
      ({ server, tool }) => !reading.has(mcpToolName(server, tool)),
    );
  }

  private lineOf(call: ChangingCall): string {
    const reason =
      call.refusalReason === null ? '' : ` (${call.refusalReason})`;
    const named = actionArguments(call, this.mask)
      .target.map(({ name, value }) => `${name}=${value}`)
      .join(', ');
    return `- ${call.outcome}${reason}, ${mcpToolName(call.server, call.tool)}${named === '' ? '' : `: ${named}`}`;
  }
}
