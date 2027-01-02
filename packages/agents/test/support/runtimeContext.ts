import { Module, type DynamicModule, type Provider } from '@nestjs/common';

import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AgentsModule,
  CLI_ACCESS,
  CLI_COMPUTER,
  LOCAL_ACTIONS,
  ON_TEXT_DELTA,
  RECORD_LIBRARY,
  type AccessAudit,
  type AccessGate,
  type AgentsConfig,
  type CliAccess,
  type CliComputer,
  type LocalActions,
  type OnTextDelta,
  type RecordLibrary,
} from '@overture-os/agents';

/** The doubles of the ports `apps/api` implements for the agents. */
export interface AgentsPorts {
  readonly access: AccessGate;
  readonly audit: AccessAudit;
  readonly library: RecordLibrary;
  /** Gets every text part of an agent's answer. */
  readonly onTextDelta: OnTextDelta;
}

/** No agent of these tests works in a CLI. */
const NO_CLI: CliAccess = {
  refusal: async () => null,
  startRefusal: async () => 'desktop_required',
};

/** No computer of a user is connected in these tests. */
const NO_COMPUTERS: LocalActions = {
  run: async () => ({ outcome: 'refused', reason: 'desktop_offline' }),
};

/** No words of these tests reach a CLI. */
const NO_CLI_COMPUTER: CliComputer = {
  deliver: async () => ({ status: 'desktop_offline' }),
};

@Module({})
class PortsModule {}

/**
 * `AgentsModule` of a test process, over the modules of `runtimeModules` (`@overture-os/runtime/testing`): the given settings and the
 * given doubles behind the port tokens. The seams with a default of the package (`AGENT_TURN_CLIENT`,
 * `EMBEDDING_CLIENT`, `CODE_RUNNER`) are replaced by the caller with `overrideProvider`.
 */
export function agentsModule(
  config: AgentsConfig,
  ports: AgentsPorts,
): DynamicModule {
  const providers: Provider[] = [
    { provide: ACCESS_GATE, useValue: ports.access },
    { provide: ACCESS_AUDIT, useValue: ports.audit },
    { provide: RECORD_LIBRARY, useValue: ports.library },
    { provide: LOCAL_ACTIONS, useValue: NO_COMPUTERS },
    { provide: CLI_ACCESS, useValue: NO_CLI },
    { provide: CLI_COMPUTER, useValue: NO_CLI_COMPUTER },
    { provide: ON_TEXT_DELTA, useValue: ports.onTextDelta },
  ];

  return AgentsModule.forRootAsync({
    imports: [{ module: PortsModule, providers, exports: providers }],
    useFactory: () => config,
  });
}
