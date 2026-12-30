import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import {
  done,
  ToolRegistry,
  type InCommitAgentTool,
} from '@overture-os/agents';
import {
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  INSTRUCTIONS_MAX_LENGTH,
  SET_PERSONAL_INSTRUCTIONS_TOOL,
  SetPersonalInstructionsArgsSchema,
  type SetPersonalInstructionsArgs,
} from '@overture-os/contracts';

import { UsersService } from '../../identity/users/users.service';

/** What the model reads of the tool (agent-guidance AC-04.7). */
const DESCRIPTION = [
  'Replace the personal instruction of the user you talk to: the text every agent working for them gets.',
  'Its current text stands after the line "Instructions from the user you work for:", in the newest platform message that has it, or else in your system prompt; without that line, or when a newer platform message says it is no longer in effect, it is empty.',
  `Pass the whole new text (at most ${INSTRUCTIONS_MAX_LENGTH} characters), the lines to keep included: it replaces the old one. An empty text removes it.`,
  'The user sees the text on a card, may edit it, and it is saved only when they confirm.',
].join('\n');

/**
 * `set_personal_instructions`: the main chat's only, `rootOnly`;
 * the card `identity.instructions` shows `{text}`, which the user may edit. On his approval the step sends the
 * call with the arguments of the decision, and the tool writes that text into the caller's own row — no argument
 * names a user. Neither the result nor the log carries the text, only its length; in a
 * schedule's run the call rule refuses it `unattended` before the card.
 */
@Injectable()
export class PersonalInstructionsTool implements OnModuleInit {
  private readonly tool: InCommitAgentTool<SetPersonalInstructionsArgs> = {
    name: SET_PERSONAL_INSTRUCTIONS_TOOL,
    description: DESCRIPTION,
    argsSchema: SetPersonalInstructionsArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    loggedArgs: ({ text }) => ({ textChars: text.length }),
    confirmation: {
      kind: IDENTITY_INSTRUCTIONS_CONFIRMATION,
      content: ({ text }) => ({ text }),
      editableArgs: true,
    },
    execute: async ({ args, caller }) => {
      await this.users.setOwnInstructions(caller.ownerId, args.text);
      return done(
        `Saved: the personal instruction is now ${args.text.length} characters long.`,
      );
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly users: UsersService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.tool);
  }
}
