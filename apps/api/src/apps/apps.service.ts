import { Injectable } from '@nestjs/common';
import {
  AppFunctions,
  type AppFunctionRunAnswer,
  McpApps,
  mcpToolNameParts,
} from '@overture-os/agents';
import type {
  AppConsentState,
  AppContent,
  AppFunctionFailedError,
  AppFunctionResult,
  McpAppToolResult,
} from '@overture-os/contracts';
import { AppConsentsRepository } from '@overture-os/db';
import { mcpAppRefused, mcpAppToolResult } from '../agents/mcp.errors';
import { AuditLog } from '../audit/audit-log';
import { httpError, httpErrorWith } from '../common/api-error';
import { IdentityDirectory } from '../identity/identity-directory';
import { LibraryService } from '../library/library.service';
import { LibraryRecords, notFound } from '../library/records/library-records';
import { isShipped } from '../library/records/plugin-rules';
import { PluginActionsService } from './plugin-actions.service';

/** An app the viewer sees, with the content of its active version. */
export interface VisibleApp {
  readonly id: string;
  /** `null` — a system record. */
  readonly ownerId: string | null;
  /** The app of a shipped plugin: its screen reads through the plugin's actions alone and asks no consent. */
  readonly shipped: boolean;
  readonly version: number;
  readonly content: AppContent;
}

/** A call of an open app: who calls, the app's id as the address names it, and the call's arguments. */
interface AppCall {
  readonly viewerId: string;
  readonly appId: string;
  readonly args: Record<string, unknown>;
}

/**
 * The open app behind every `/api/apps/:appId/...` route: found by the library's visibility condition, its active
 * version read once. An app the viewer does not see, a deleted one and a record of another kind answer 404
 * RECORD_NOT_FOUND, each with an `access_denied` audit record. A function run and an MCP call go with the viewer's
 * rights, so another's app runs them only after the viewer consented to its active version; they answer their value
 * or throw their HTTP error.
 */
@Injectable()
export class AppsService {
  constructor(
    private readonly records: LibraryRecords,
    private readonly identity: IdentityDirectory,
    private readonly auditLog: AuditLog,
    private readonly functions: AppFunctions,
    private readonly mcpApps: McpApps,
    private readonly consents: AppConsentsRepository,
    private readonly library: LibraryService,
    private readonly pluginActions: PluginActionsService,
  ) {}

  async visibleApp(viewerId: string, appId: string): Promise<VisibleApp> {
    return (
      (await this.findVisible(viewerId, appId)) ?? this.missing(viewerId, appId)
    );
  }

  /** `undefined` — no app the viewer sees. */
  private async findVisible(
    viewerId: string,
    appId: string,
  ): Promise<VisibleApp | undefined> {
    const record = await this.records.visibleOne(
      await this.identity.viewerOf(viewerId),
      appId,
    );
    if (record?.body.kind !== 'app') return undefined;
    return {
      id: record.id,
      ownerId: record.ownerId,
      shipped: isShipped(record),
      version: record.version,
      content: record.body.content,
    };
  }

  /** A visible app whose store and MCP tools are called directly: any but a shipped plugin's, which answers as missing. */
  async personalApp(viewerId: string, appId: string): Promise<VisibleApp> {
    const app = await this.visibleApp(viewerId, appId);
    return app.shipped ? this.missing(viewerId, appId) : app;
  }

  private async missing(viewerId: string, appId: string): Promise<never> {
    await this.auditLog.record({
      kind: 'access_denied',
      actor: viewerId,
      objectType: 'app',
      objectId: appId,
      outcome: 'rejected',
      reason: 'not_found',
    });
    throw notFound();
  }

  /** Whether the viewer may run the app's calls: a shipped one, his own, or he consented to its active version. */
  private async consented(viewerId: string, app: VisibleApp): Promise<boolean> {
    return (
      app.shipped ||
      app.ownerId === viewerId ||
      this.consents.exists({ viewerId, appId: app.id, version: app.version })
    );
  }

  /** Throws 403 APP_CONSENT_REQUIRED, audited, when the viewer may not run the app's calls. */
  private async requireConsent(
    viewerId: string,
    app: VisibleApp,
  ): Promise<void> {
    if (await this.consented(viewerId, app)) return;
    await this.auditLog.record({
      kind: 'access_denied',
      actor: viewerId,
      objectType: 'app',
      objectId: app.id,
      outcome: 'rejected',
      reason: 'no_consent',
    });
    throw httpError('APP_CONSENT_REQUIRED');
  }

  /** The viewer's consent to the app's active version; the owner's is always given. */
  async consentState(
    viewerId: string,
    appId: string,
  ): Promise<AppConsentState> {
    const app = await this.visibleApp(viewerId, appId);
    return {
      version: app.version,
      consented: await this.consented(viewerId, app),
    };
  }

  /**
   * Stores the viewer's consent to the version he saw; it must be the active one, else 409
   * RECORD_VERSION_CONFLICT. The owner stores none.
   */
  async consent(
    viewerId: string,
    appId: string,
    version: number,
  ): Promise<AppConsentState> {
    const app = await this.visibleApp(viewerId, appId);
    if (app.ownerId !== viewerId) {
      if (version !== app.version) throw httpError('RECORD_VERSION_CONFLICT');
      await this.consents.insert({ viewerId, appId: app.id, version });
    }
    return { version: app.version, consented: true };
  }

  /**
   * A function of the app's active version run in the sandbox, the call's arguments its `input`: its value, or
   * `null` — nothing to answer — when the client is gone and `signal` aborted the run. The app of a shipped plugin runs
   * only its reading actions, in the conversation `threadId` or a new chat of the project `projectId`; a personal app
   * knows no conversation.
   */
  async callFunction(
    call: AppCall & {
      readonly functionName: string;
      readonly threadId?: string;
      readonly projectId?: string;
      readonly installationId: string | null;
      readonly signal: AbortSignal;
    },
  ): Promise<AppFunctionResult | null> {
    const { viewerId, appId } = call;
    const app = await this.findVisible(viewerId, appId);
    // The viewer's list holds no app of a shipped plugin he turned off.
    if (app === undefined || app.shipped) {
      const plugin = (await this.library.shippedPlugins(viewerId)).find(
        (candidate) => candidate.appId === appId,
      );
      if (plugin === undefined) return this.missing(viewerId, appId);
      return appFunctionResult(await this.pluginActions.read(plugin, call));
    }
    await this.requireConsent(viewerId, app);
    const fn = app.content.functions.find(
      (candidate) => candidate.name === call.functionName,
    );
    if (fn === undefined) throw httpError('APP_FUNCTION_NOT_FOUND');
    return appFunctionResult(
      await this.functions.run({
        scope: { appId: app.id, viewerId },
        fn,
        input: call.args,
        signal: call.signal,
      }),
    );
  }

  /** A read tool of an MCP server, `mcp__<server>__<tool>`, called with the viewer's rights. */
  async callTool(
    call: AppCall & { readonly tool: string },
  ): Promise<McpAppToolResult> {
    const app = await this.personalApp(call.viewerId, call.appId);
    await this.requireConsent(call.viewerId, app);
    const parts = mcpToolNameParts(call.tool);
    if (parts === null) throw httpError('VALIDATION_FAILED');
    const answer = await this.mcpApps.callTool(
      {
        ownerId: call.viewerId,
        server: parts.server,
        source: { kind: 'app', appId: app.id },
      },
      { tool: parts.tool, args: call.args },
    );
    return mcpAppToolResult(answer, call.tool);
  }
}

/**
 * The HTTP answer of a function run: its value; 422 `APP_FUNCTION_FAILED` with the reason; 409 `MCP_APP_REFUSED`
 * naming the first refused call; `null` when the client is gone.
 */
function appFunctionResult(
  answer: AppFunctionRunAnswer,
): AppFunctionResult | null {
  switch (answer.kind) {
    case 'value':
      return { value: answer.value };
    case 'failed':
      throw httpErrorWith('APP_FUNCTION_FAILED', {
        reason: answer.reason,
        text: answer.text,
        timeoutSeconds: answer.timeoutSeconds,
      } satisfies Pick<
        AppFunctionFailedError,
        'reason' | 'text' | 'timeoutSeconds'
      >);
    case 'refused':
      throw mcpAppRefused(answer.reason, answer.tool);
    case 'aborted':
      return null;
  }
}
