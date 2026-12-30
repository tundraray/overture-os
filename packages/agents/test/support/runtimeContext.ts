import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  type AccessAudit,
  type AccessGate,
  type AgentsConfig,
  AgentsModule,
  CLI_ACCESS,
  type CliAccess,
  LOCAL_ACTIONS,
  type LocalActions,
  ON_TEXT_DELTA,
  type OnTextDelta,
  RECORD_LIBRARY,
  type RecordLibrary,
} from '@overture-os/agents';
import { type DynamicModule, Module, type Provider } from '@nestjs/common';

/** The doubles of the ports `apps/api` implements for the agents. */
export interface AgentsPorts {
  readonly access: AccessGate;
  readonly audit: AccessAudit;
  readonly library: RecordLibrary;
  /** Gets every text part of an agent's answer; none by default. */
  readonly onTextDelta?: OnTextDelta;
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
    ...(ports.onTextDelta === undefined
      ? []
      : [{ provide: ON_TEXT_DELTA, useValue: ports.onTextDelta }]),
  ];
  return AgentsModule.forRootAsync({
    imports: [{ module: PortsModule, providers, exports: providers }],
    useFactory: () => config,
  });
}
