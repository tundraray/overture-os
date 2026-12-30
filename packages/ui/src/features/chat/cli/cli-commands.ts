import type { CliExecutor } from '@overture-os/contracts';

/** What the user runs in his terminal, and where the program is described: none of it depends on the language. */
export const CLI_COMMANDS: Record<
  CliExecutor,
  { signIn: string; mcpSignIn: (server: string) => string; guideUrl: string }
> = {
  codex: {
    signIn: 'codex login',
    mcpSignIn: (server) => `codex mcp login ${server}`,
    guideUrl: 'https://developers.openai.com/codex/cli',
  },
  claude_code: {
    signIn: 'claude auth login',
    mcpSignIn: (server) => `claude mcp login ${server}`,
    guideUrl: 'https://code.claude.com/docs/en/setup',
  },
};
