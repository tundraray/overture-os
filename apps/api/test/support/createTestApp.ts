import { rmSync } from 'node:fs';
import { inspect } from 'node:util';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types.js';

import {
  AGENT_TURN_CLIENT,
  AgentsEmbeddings,
  AgentsProviders,
  EMBEDDING_CLIENT,
  McpRegistry,
  ViewOperations,
} from '@overture-os/agents';
import {
  createScriptedEmbeddings,
  createScriptedModel,
  registerFixtureServers,
  type ScriptedEmbeddings,
  type ScriptedModel,
} from '@overture-os/agents/testing';
import { DATABASE_CONNECTION, type DatabaseConnection } from '@overture-os/db';
import {
  createFixtureFiles,
  readFixtureLog,
  startFixtureProcess,
  type FixtureFaultRule,
  type FixtureFiles,
  type FixtureProcess,
  type FixtureSource,
} from '@overture-os/mcp-fixture';
import { CLOCK, type Clock } from '@overture-os/runtime';

import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { GOOGLE_ISSUER_URL } from '../../src/identity/identity.tokens';
import { PushSender } from '../../src/push/push-sender';

import { runName } from './mcp-servers';

export interface TestAppOptions {
  /** The scripted model double behind `AGENT_TURN_CLIENT`; default — one with no scripts. */
  model?: ScriptedModel;
  /** The scripted embeddings double behind `EMBEDDING_CLIENT`; default — a fresh one, so no request leaves the process. */
  embeddings?: ScriptedEmbeddings;
  /** Runs the runtime workers (`RUNTIME_WORKERS=on`); default — as `vitest.config.e2e.ts` sets it (off). */
  workers?: boolean;
  /** The time of one step (`RUNTIME_STEP_MS`); default — the runtime's. */
  stepMs?: number;
  /**
   * Starts a fixture process writing into `fixtureLog` and registers the run's server of each source at
   * its shared-token path once the app is up; without it no fixture process runs.
   */
  mcpServers?: readonly FixtureSource[];
  /**
   * Fault rules of the fixture process (`holdCall`), written before the boot; the process reads them on
   * every call. Latches come from the given files (`files.latch(name)`; the same name later gives the
   * same latch through `fixtureLog.latch(name)`).
   */
  faults?: (files: FixtureFiles) => readonly FixtureFaultRule[];
  /** Issuers of the provider types fixed in code: `google` points at this issuer (the test issuer). */
  providerEndpoints?: { google: string };
  /** Keeps every console line the process writes while the app lives in `TestApp.log` (the secrets scan). */
  captureLog?: boolean;
  /** Replaces the runtime's `CLOCK`, so the terms of tasks come when a test says. */
  clock?: Clock;
  /** Replaces `PushSender`, the one caller of `web-push`, so a push never leaves the process. */
  pushSender?: PushSender;
}

/** The services of the agents package the tests reach directly. */
export interface TestAgents {
  readonly mcp: McpRegistry;
  readonly providers: AgentsProviders;
  readonly embeddings: AgentsEmbeddings;
  readonly sessions: ViewOperations;
}

export interface TestApp {
  /** Initialised app with `configureApp` applied: requests go to `/api/...`. */
  app: INestApplication<App>;
  model: ScriptedModel;
  embeddings: ScriptedEmbeddings;
  /** The fixture files of this app: the call log of its fixture process, fault rules, latches. */
  fixtureLog: FixtureFiles;
  /** The fixture process started for `mcpServers`; reading it without that option throws. */
  readonly fixture: FixtureProcess;
  /** The app's agents services, for reads the API does not offer. */
  agents: TestAgents;
  /** The app's pool (`DATABASE_CONNECTION`): rows the plan's tests name and `pg_terminate_backend`. */
  pool: DatabaseConnection['pool'];
  /** With `captureLog`: the console lines (logger records are JSON lines) from the boot until `close`; else empty. */
  log: readonly string[];
  /** Closes the app, stops the fixture process and removes the fixture files. */
  close(): Promise<void>;
}

/**
 * Boots the real `AppModule` against the docker-compose Postgres (`pnpm db:up`) with only
 * `AGENT_TURN_CLIENT` and `EMBEDDING_CLIENT` replaced by the scripted doubles of `@overture-os/agents/testing` —
 * no network, no provider keys. The providers, the catalogue and the default models are the database's: a suite
 * sets its own through `access.ts` `useRunModels`. With `mcpServers` the MCP servers are one fixture process writing
 * into this app's call log, registered in the registry under the run's names after the boot. The runtime's variables are
 * set for the boot only and restored once the app is initialised. The app listens on a port of `127.0.0.1`, and the
 * helpers reach it as `http://localhost:<port>` (session.ts `apiOrigin`).
 */
export async function createTestApp(
  options: TestAppOptions = {},
): Promise<TestApp> {
  const model = options.model ?? createScriptedModel();
  const embeddings = options.embeddings ?? createScriptedEmbeddings();
  const fixtureLog = createFixtureFiles('api-e2e');
  if (options.faults) fixtureLog.setFaults(options.faults(fixtureLog));

  const fixtureProcess =
    options.mcpServers === undefined
      ? undefined
      : await startFixtureProcess(fixtureLog);

  const restoreEnv = setEnv({
    ...(options.workers ? { RUNTIME_WORKERS: 'on' } : {}),
    ...(options.stepMs === undefined
      ? {}
      : { RUNTIME_STEP_MS: String(options.stepMs) }),
  });

  const log = options.captureLog ? captureConsole() : undefined;
  let app: INestApplication<App>;

  try {
    let builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AGENT_TURN_CLIENT)
      .useValue(model.turnClient)
      .overrideProvider(EMBEDDING_CLIENT)
      .useValue(embeddings.client);

    if (options.providerEndpoints !== undefined) {
      builder = builder
        .overrideProvider(GOOGLE_ISSUER_URL)
        .useValue(options.providerEndpoints.google);
    }
    if (options.clock !== undefined) {
      builder = builder.overrideProvider(CLOCK).useValue(options.clock);
    }
    if (options.pushSender !== undefined) {
      builder = builder
        .overrideProvider(PushSender)
        .useValue(options.pushSender);
    }

    const moduleRef = await builder.compile();
    const nestApp = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(nestApp);
    app = nestApp;
    await app.init();
    await app.listen(0, '127.0.0.1');
  } catch (error) {
    log?.restore();
    await fixtureProcess?.stop();
    throw error;
  } finally {
    restoreEnv();
  }

  const agents: TestAgents = {
    mcp: app.get(McpRegistry),
    providers: app.get(AgentsProviders),
    embeddings: app.get(AgentsEmbeddings),
    sessions: app.get(ViewOperations),
  };

  const close = async () => {
    try {
      await app.close();
    } finally {
      log?.restore();
      await fixtureProcess?.stop();
      rmSync(fixtureLog.dir, { recursive: true, force: true });
    }
  };

  if (fixtureProcess !== undefined && options.mcpServers !== undefined) {
    try {
      await registerFixtureServers(
        agents,
        fixtureProcess,
        options.mcpServers,
        runName,
      );
    } catch (error) {
      await close();
      throw error;
    }
  }

  return {
    app,
    model,
    embeddings,
    fixtureLog,
    get fixture(): FixtureProcess {
      if (fixtureProcess === undefined) {
        throw new Error(
          'createTestApp started no fixture process: pass mcpServers',
        );
      }

      return fixtureProcess;
    },
    agents,
    pool: app.get<DatabaseConnection>(DATABASE_CONNECTION).pool,
    log: log?.lines ?? [],
    close,
  };
}

/**
 * The app of the boot that is up now: what a helper keeps of it (a restore, a `ChatApi`) reaches the new app after a
 * suite restarts, never the closed one.
 */
export function appOfBoot(current: () => TestApp): TestApp['app'] {
  return new Proxy({} as TestApp['app'], {
    get(_target, property) {
      const { app } = current();
      const value: unknown = Reflect.get(app, property);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(app)
        : value;
    },
  });
}

const CONSOLE_METHODS = ['debug', 'info', 'log', 'warn', 'error'] as const;

/**
 * Records every line written through `console` (the logger's console sink, Nest's own output) and still
 * prints it; `restore` puts the original methods back.
 */
function captureConsole(): { lines: string[]; restore(): void } {
  const lines: string[] = [];

  const originals = CONSOLE_METHODS.map(
    (method) => [method, console[method]] as const,
  );

  for (const [method, original] of originals) {
    console[method] = (...args: unknown[]) => {
      lines.push(
        args
          .map((arg) => (typeof arg === 'string' ? arg : inspect(arg)))
          .join(' '),
      );

      original.apply(console, args);
    };
  }

  return {
    lines,
    restore: () => {
      for (const [method, original] of originals) console[method] = original;
    },
  };
}

/** Sets the variables and returns the function that puts back their previous values. */
function setEnv(values: Readonly<Record<string, string>>): () => void {
  const previous = Object.entries(values).map(
    ([name]) => [name, process.env[name]] as const,
  );

  Object.assign(process.env, values);

  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

/** The tools of the calls that reached the fixture servers, in order. */
export function sentTools({ fixtureLog }: TestApp): string[] {
  return readFixtureLog(fixtureLog.callLog).map((entry) => entry.tool);
}
