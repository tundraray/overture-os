import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  AgentsModule as AgentsPackageModule,
  McpAccounts,
  parseAgentsConfig,
  type AgentsConfig,
} from '@overture-os/agents';
import { BackgroundPasses } from '@overture-os/runtime';

import { AccessModule } from '../access/access.module';
import { SCHEDULE_PASS_BATCH, SCHEDULE_PASS_PERIOD_MS } from '../chat/due-pass';
import { ASSISTANT_NAMES } from '../i18n/texts';
import { IdentityModule } from '../identity/identity.module';
import { createAppLogger } from '../logging/app-logger';
import { SettingsModule } from '../settings/settings.module';

import { AdminMcpServersController } from './admin-mcp-servers.controller';
import { AdminModelProvidersController } from './admin-model-providers.controller';
import { AdminToolResultsController } from './admin-tool-results.controller';
import { AgentsPortsModule } from './agents-ports.module';
import { McpAdminService } from './mcp-admin.service';
import { McpConnectionsController } from './mcp-connections.controller';
import { ModelProvidersAdminService } from './model-providers-admin.service';

/** The variables of Runtime settings (design-agents.md) that `parseAgentsConfig` checks. */
const AGENTS_VARIABLES = [
  'AGENT_MAX_DEPTH',
  'MCP_CALL_TIMEOUT_MS',
  'CODE_RUN_TIMEOUT_MS',
  'CODE_RUN_MEMORY_MB',
  'CODE_RUN_MAX_TOOL_CALLS',
  'CODE_RUN_MAX_CONCURRENT',
  'CODE_RUN_MAX_CONCURRENT_PER_USER',
  // Development (`http` MCP addresses allowed) is anything but `production`.
  'NODE_ENV',
] as const;

/**
 * Reads the agents settings through `read` (the application's environment) and parses them with
 * `parseAgentsConfig` (ADR-0004: only `apps/api` reads the environment). An invalid value throws naming
 * the variable, which stops the start. The assistant's default names come from the server's texts.
 */
function readAgentsSettings(
  read: (name: string) => string | undefined,
): AgentsConfig {
  return {
    ...parseAgentsConfig(
      Object.fromEntries(AGENTS_VARIABLES.map((name) => [name, read(name)])),
    ),
    assistantNames: ASSISTANT_NAMES,
  };
}

/**
 * The agents package in `apps/api` (composition-root.md, design-agents.md C2 `api`, design-chat.md):
 * the package's module with the settings read from the environment and the ports of
 * `AgentsPortsModule`, over the services of `RuntimeModule` and the pool of `DbModule`. It logs through a
 * logger of its own.
 */
const agentsPackage = AgentsPackageModule.forRootAsync({
  imports: [AgentsPortsModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) =>
    readAgentsSettings((name) => config.get<string>(name)),
  // Provider keys reach the mask through the process's secret memory, not a list (KD-7).
  logger: () => createAppLogger(process.env),
});

/**
 * The agents in `apps/api`: imports the package's module and hands its services on to the modules that
 * import this one. The package registers its agents, handlers, task end hooks and system tools in
 * `onModuleInit`; upper modules register their tools in theirs; the tools library closes in
 * `onApplicationBootstrap`.
 *
 * Its controllers are the HTTP layer of `McpRegistry` and `McpAccounts` (a user's MCP accounts and the admin's registry),
 * of `AgentsProviders` (the admin's model provider registry) and the admin's settings of large tool results
 * (through `SettingsService`).
 *
 * It registers the pass over the users' MCP connections with a known end (`McpAccounts.passDue`) in the runtime's
 * background passes.
 */
@Module({
  imports: [IdentityModule, AccessModule, SettingsModule, agentsPackage],
  controllers: [
    McpConnectionsController,
    AdminMcpServersController,
    AdminToolResultsController,
    AdminModelProvidersController,
  ],
  providers: [McpAdminService, ModelProvidersAdminService],
  exports: [agentsPackage],
})
export class AgentsModule implements OnModuleInit {
  constructor(
    @Inject(BackgroundPasses) private readonly passes: BackgroundPasses,
    @Inject(McpAccounts) private readonly accounts: McpAccounts,
  ) {}

  onModuleInit(): void {
    this.passes.register({
      name: 'mcp-connections',
      periodMs: SCHEDULE_PASS_PERIOD_MS,
      pass: () => this.accounts.passDue(SCHEDULE_PASS_BATCH),
    });
  }
}
