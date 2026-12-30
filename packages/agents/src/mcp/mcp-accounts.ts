import {
  exchangeAuthorization,
  isSpecType,
  IssuerMismatchError,
  OAuthError,
  OAuthErrorCode,
  refreshAuthorization,
  startAuthorization,
  UnauthorizedError,
  type AuthorizationServerMetadata,
  type OAuthClientInformationMixed,
  type OAuthTokens,
} from '@modelcontextprotocol/client';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import {
  rememberSecret,
  type LogFields,
  type Logger,
} from '@overture-os/common';
import {
  AGENTS_CONNECT_CONFIRMATION,
  McpConnectCardSchema,
  McpPersonalModeSchema,
  McpServerModeSchema,
  type McpConnectCard,
  type McpConnection,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  Db,
  ExpiryWarning,
  McpAccountsRepository,
  McpServersRepository,
  RuntimeTasksRepository,
  type McpAccountRow,
  type McpServerRow,
  type McpTokens,
} from '@overture-os/db';
import {
  passDueRows,
  QUESTION_TASK_TYPE,
  TaskControl,
} from '@overture-os/runtime';

import {
  SECRET_MARK,
  SYSTEM_ACTOR,
  type AccessAudit,
  type AccessGate,
  type McpTokenChangedEntry,
  type ToolAccess,
} from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
} from '../agents.tokens';
import type { AgentsConfig } from '../config';
import { signalConversation } from '../session/conversation-signal';

import {
  ConnectRequests,
  type ConnectRequest,
  type ConnectTarget,
} from './connect-requests';
import { connectionNotice, type ConnectionEvent } from './connection-notice';
import {
  isConnected,
  knownEnd,
  plannedWarning,
  warnedBy,
  type ConnectedAccount,
} from './connection-term';
import { deadlineFetch, type McpAuth } from './mcp-client';
import { notFound } from './mcp-errors';
import {
  failureName,
  transportFailureReason,
  type McpFailure,
} from './mcp-failure';
import {
  allowedServerTools,
  isModelVisible,
  isPersonalServer,
  usableServer,
} from './mcp-tool';
import { ServerSchedules } from './server-schedules';
import { checkServerUrl } from './server-url';

/** A token closer than this to its end is refreshed before the call (Runtime settings). */
const REFRESH_BEFORE_EXPIRY_MS = 60 * 1000;

/** Where a personal token came from, for the log: the user's list, a connection card or the admin's registration. */
export type McpTokenSource = 'list' | 'card' | 'registration';

/** Why a connection ended: the refresh was refused, the server answered 401, or its known end has passed. */
type EndReason = 'refresh_refused' | 'unauthorized' | 'expired';

/** What the owner was told of his connection, for the log: the schedules are counted, never named. */
interface Told {
  readonly notified: boolean;
  readonly schedules: number;
}

/** A personal token to store for the pair «user — server» (personal-token KD-1); never logged. */
export interface McpTokenSave {
  readonly ownerId: string;
  readonly server: string;
  readonly token: string;
  readonly source: McpTokenSource;
}

/** A server the user may use and the names of its tools he has the right to (deep-agents KD-3). */
export interface UsableMcpServer {
  readonly server: string;
  readonly tools: readonly string[];
}

export interface McpConnectBegin {
  readonly ownerId: string;
  readonly server: string;
  readonly target: ConnectTarget;
  /**
   * The id of the connection card the user connects from (personal-token KD-4): when it names his open
   * `agents.connect` card for this server, the return leads to the card's conversation; otherwise it does nothing.
   */
  readonly decision?: string;
  /** The server's own return address, `<public address>/api/mcp/oauth/callback/<server>`, built by the controller (ADR-0014). */
  readonly redirectUrl: string;
}

/**
 * Where the browser goes: to the authorization server, or back with `connect_failed` — to the conversation of the
 * connection card it came from (`conversationId`), otherwise to "My access".
 */
export type McpConnectStart =
  | { readonly kind: 'redirect'; readonly authorizationUrl: URL }
  | { readonly kind: 'refused'; readonly conversationId: string | null };

/** The return from the authorization server, as the callback received it, with the session's user. */
export interface McpConnectReturn {
  readonly ownerId: string;
  /** The session's admin right at the moment of the return (DC-13). */
  readonly isAdmin: boolean;
  /** The server of the return address the callback arrived at (its path). */
  readonly server: string;
  readonly state: string;
  readonly code?: string;
  readonly iss?: string;
  readonly error?: string;
}

export type McpConnectOutcome =
  'connected' | 'connect_failed' | 'access_denied';

/** How the return ended; no token leaves the package. `request` is absent when no request matched `state`. */
export interface McpConnectFinish {
  readonly outcome: McpConnectOutcome;
  readonly request: {
    readonly server: string;
    readonly target: ConnectTarget;
    /** The conversation of the connection card the request was begun from; `null` — from the list. */
    readonly conversationId: string | null;
  } | null;
}

/** The credentials of one call, or why the call gets none and is not sent (KD-5, DC-3). */
export type McpCredentials =
  | {
      readonly kind: 'ready';
      /** The server address, read with the credentials from the same row. */
      readonly url: string;
      readonly auth: McpAuth;
      /**
       * Called when the call ended `auth_required`: the server refused the token, even a refreshed one, so the
       * connection ends unless the call's refresh already ended it. A no-op for a shared token.
       */
      rejected(): Promise<void>;
    }
  | McpFailure
  /** The server is not registered — or, for an agent's call, is switched off: nothing is sent. */
  | { readonly kind: 'server_gone' };

/** What an `oauth` server row gives the OAuth functions of the SDK. */
interface OAuthServer {
  readonly url: string;
  readonly metadata: AuthorizationServerMetadata;
  readonly client: OAuthClientInformationMixed;
}

/** The SDK's metadata as the registry stored it (T2.3); anything else in the row is a defect. */
function oauthServerOf(row: McpServerRow): OAuthServer {
  const metadata: unknown = row.oauthServer;
  if (
    row.oauthClientId === null ||
    !(
      isSpecType.OAuthMetadata(metadata) ||
      isSpecType.OpenIdProviderDiscoveryMetadata(metadata)
    )
  ) {
    throw new Error(
      `MCP server ${row.name} has no usable OAuth client registration`,
    );
  }
  if (row.oauthClientSecret !== null) rememberSecret(row.oauthClientSecret);
  const client =
    row.oauthClientSecret === null
      ? { client_id: row.oauthClientId }
      : { client_id: row.oauthClientId, client_secret: row.oauthClientSecret };
  return { url: row.url, metadata, client };
}

function isOAuthServer(row: McpServerRow | undefined): row is McpServerRow {
  return row !== undefined && row.mode === McpServerModeSchema.enum.oauth;
}

function isTokenServer(row: McpServerRow | undefined): row is McpServerRow {
  return row !== undefined && row.mode === McpServerModeSchema.enum.token;
}

/** An open question's input as an `agents.connect` card stores it: the card's content, or `undefined` for another. */
const ConnectQuestionSchema = z.object({
  kind: z.literal(AGENTS_CONNECT_CONFIRMATION),
  payload: z.object({ content: McpConnectCardSchema }),
});

export function connectCardOf(input: unknown): McpConnectCard | undefined {
  const parsed = ConnectQuestionSchema.safeParse(input);
  return parsed.success ? parsed.data.payload.content : undefined;
}

/** The audit record of a personal token that was there before or not, and is there now or not (DC-5). */
function tokenChanged(
  actor: string,
  server: string,
  change: { readonly before: boolean; readonly after: boolean },
): McpTokenChangedEntry {
  const mark = { token: SECRET_MARK } as const;
  return {
    kind: 'mcp_token_changed',
    actor,
    objectType: 'mcp_server',
    objectId: server,
    before: change.before ? mark : null,
    after: change.after ? mark : null,
    outcome: change.after ? 'saved' : 'removed',
  };
}

/**
 * Registers a user's tokens as secrets of the process, so the logger and every masker redact them
 * wherever they appear — an error of the query that stores them included.
 */
function rememberTokens(tokens: {
  readonly accessToken: string;
  readonly refreshToken: string | null;
}): void {
  rememberSecret(tokens.accessToken);
  if (tokens.refreshToken !== null) rememberSecret(tokens.refreshToken);
}

/** Tokens as stored, registered as secrets: `expires_in` seconds from now becomes the end of the access. */
function tokensOf(tokens: OAuthTokens, now: Date): McpTokens {
  rememberTokens({
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
  });
  const term = {
    refreshToken: tokens.refresh_token ?? null,
    expiresAt:
      tokens.expires_in === undefined
        ? null
        : new Date(now.getTime() + tokens.expires_in * 1000),
  };
  return {
    accessToken: tokens.access_token,
    ...term,
    expiryWarning: plannedWarning(term, now),
  };
}

/** Seconds of access left, for the log; the token itself never is. */
function expiresIn(expiresAt: Date | null): number | null {
  return expiresAt === null
    ? null
    : Math.round((expiresAt.getTime() - Date.now()) / 1000);
}

function expiresSoon(account: McpAccountRow): boolean {
  return (
    account.expiresAt !== null &&
    account.expiresAt.getTime() - Date.now() < REFRESH_BEFORE_EXPIRY_MS
  );
}

/** The known end of the connection when it has already passed. */
function passedEnd(account: McpAccountRow, now: Date): Date | null {
  const end = knownEnd(account);
  return end !== null && end <= now ? end : null;
}

/** The list names the schedules of a connection that has ended or whose warning moment has passed. */
function namesSchedules(account: McpAccountRow | undefined): boolean {
  return (
    account !== undefined &&
    (!isConnected(account) || account.expiryWarning === ExpiryWarning.passed)
  );
}

/** The row of the user's list for a server and his account on it. */
function connectionOf(
  row: McpServerRow,
  account: McpAccountRow | undefined,
  schedules: readonly string[],
): McpConnection {
  const server = {
    server: row.name,
    url: row.url,
    mode: McpPersonalModeSchema.parse(row.mode),
  };
  if (account === undefined) return { ...server, status: 'needs_auth' };
  if (isConnected(account))
    return {
      ...server,
      status: 'connected',
      expiresAt: knownEnd(account)?.toISOString() ?? null,
      schedules: [...schedules],
    };
  if (account.expiresAt === null)
    throw new Error(`The ended connection to ${row.name} has no time of end`);
  return {
    ...server,
    status: 'ended',
    endedAt: account.expiresAt.toISOString(),
    schedules: [...schedules],
  };
}

function isInvalidGrant(error: unknown): boolean {
  return (
    error instanceof OAuthError && error.code === OAuthErrorCode.InvalidGrant
  );
}

/** A failed code exchange that is the authorization server's or the network's, not a defect. */
function isExchangeFailure(error: unknown): boolean {
  return (
    error instanceof IssuerMismatchError ||
    error instanceof OAuthError ||
    transportFailureReason(error) !== undefined
  );
}

/**
 * Accounts of users on `oauth` and `token` servers: the connection by OAuth with PKCE or by a personal token the user
 * pastes, the token read from the database at the moment of the call and an OAuth one refreshed before it, and the
 * connection ended (`end`) when access is lost: its row stays without tokens, with the time of the end, until the user
 * connects again or disconnects. Every change of a personal token is audited as `mcp_token_changed` through
 * `ACCESS_AUDIT`, in the transaction of the change. Tokens live in `mcp_accounts` only; in process memory are the
 * connection requests and the refreshes in flight. The authorization server is called outside any transaction
 * (repository-over-transaction.md). No operation returns a token, and none is logged.
 */
@Injectable()
export class McpAccounts {
  /** One refresh at a time per access token of a pair «server — owner»: the others wait for it. */
  private readonly refreshes = new Map<
    string,
    Promise<ConnectedAccount | undefined>
  >();
  private readonly logger: Logger;
  /** `MCP_CALL_TIMEOUT_MS`: bounds a code exchange and a token refresh. */
  private readonly callTimeoutMs: number;
  /** Development only: an `http` authorization address passes the address rule. */
  private readonly allowHttp: boolean;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(McpServersRepository)
    private readonly mcpServerRows: McpServersRepository,
    @Inject(McpAccountsRepository)
    private readonly mcpAccountRows: McpAccountsRepository,
    @Inject(ConnectRequests) private readonly requests: ConnectRequests,
    @Inject(ServerSchedules) private readonly schedules: ServerSchedules,
    /** The owner's open questions, the cards an account write closes, and the sender of his live events. */
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: RuntimeTasksRepository,
    /** The conversation of the connection card, as its owner sees it. */
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<ConversationsRepository, 'root'>,
    @Inject(TaskControl) private readonly tasks: Pick<TaskControl, 'answer'>,
    /** The one access check (Contract, for `access`): the same as in the turn's tool set and a call from code. */
    @Inject(ACCESS_GATE) private readonly access: Pick<AccessGate, 'tools'>,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
    @Inject(AGENTS_CONFIG)
    config: Pick<AgentsConfig, 'mcpCallTimeoutMs' | 'allowHttpUrls'>,
  ) {
    this.logger = logger.child({ service: 'agents.mcp' });
    this.callTimeoutMs = config.mcpCallTimeoutMs;
    this.allowHttp = config.allowHttpUrls;
  }

  /**
   * Enabled `oauth` and `token` servers with at least one tool the gate allows the user, by name, with their
   * mode and the state of his connection; none for a disabled user. The schedules are read once, and only when a
   * row names them.
   */
  async connections(ownerId: string): Promise<McpConnection[]> {
    const servers = (await this.usableServers(ownerId)).rows.filter(
      isPersonalServer,
    );
    if (servers.length === 0) return [];
    const accounts = new Map(
      (await this.mcpAccountRows.listOwned(ownerId)).map((account) => [
        account.server,
        account,
      ]),
    );
    const naming = servers
      .map((row) => row.name)
      .filter((name) => namesSchedules(accounts.get(name)));
    const schedules: ReadonlyMap<string, readonly string[]> =
      naming.length === 0
        ? new Map()
        : await this.schedules.namesByServer(ownerId, naming);
    return servers.map((row) =>
      connectionOf(row, accounts.get(row.name), schedules.get(row.name) ?? []),
    );
  }

  /**
   * Saves or replaces the user's own token on an enabled `token` server he may use (AC-41.2, KD-1): the token
   * is not checked. A server that is missing, switched off, in another mode or not allowed to him is the same
   * `MCP_SERVER_NOT_FOUND`, and nothing is stored.
   */
  async saveToken(input: McpTokenSave): Promise<readonly string[]> {
    rememberSecret(input.token);
    const row = await this.mcpServerRows.find(input.server);
    if (
      !isTokenServer(row) ||
      !usableServer(row, await this.access.tools(input.ownerId))
    ) {
      this.logger.warn('mcp token not saved', {
        server: input.server,
        ownerId: input.ownerId,
        source: input.source,
        outcome: 'not_found',
      });
      throw notFound(input.server);
    }
    return this.storeToken(input);
  }

  /**
   * The content of a connection card for the server: an enabled `oauth` or `token` server with at least one tool the
   * gate allows the user; `undefined` otherwise. Whether the user is connected already is not read here: the caller asks
   * only for a server of the step's list of those to connect, or for the server that has just refused a call for want of
   * an account.
   */
  async connectCard(
    ownerId: string,
    server: string,
  ): Promise<McpConnectCard | undefined> {
    const row = await this.mcpServerRows.find(server);
    if (
      row === undefined ||
      !isPersonalServer(row) ||
      !usableServer(row, await this.access.tools(ownerId))
    )
      return undefined;
    return {
      server: row.name,
      url: row.url,
      mode: McpPersonalModeSchema.parse(row.mode),
    };
  }

  /**
   * Writes the pair's account with the token as its access token — no refresh token, no end — its
   * `mcp_token_changed` record and `{ approve: true }` to every open connection card of the pair, in the transaction
   * open here or in its own (DC-2). Returns the ids of the cards it closed. The caller has decided the user may
   * hold the token: `saveToken` by the right, the registration as the admin's own account (KD-6).
   */
  async storeToken(input: McpTokenSave): Promise<readonly string[]> {
    const { ownerId, server, token, source } = input;
    rememberSecret(token);
    const { replaced, closed } = await this.db.transaction(async () => {
      const before = isConnected(
        await this.mcpAccountRows.find(server, ownerId),
      );
      await this.mcpAccountRows.upsert({
        ownerId,
        server,
        accessToken: token,
        refreshToken: null,
        expiresAt: null,
        expiryWarning: null,
      });
      await this.audit(tokenChanged(ownerId, server, { before, after: true }));
      return {
        replaced: before,
        closed: await this.closeConnectCards(ownerId, server),
      };
    });
    this.logger.info('mcp token saved', {
      server,
      ownerId,
      source,
      outcome: replaced ? 'replaced' : 'saved',
      closedCards: closed,
    });
    return closed;
  }

  /**
   * Answers `{ approve: true }` to every open `agents.connect` card of the user for the server, in the
   * transaction open here: the card leaves the stack once the server is connected by any path (DC-2, Invariant 2).
   * Returns the ids of the cards this answer closed.
   */
  private async closeConnectCards(
    ownerId: string,
    server: string,
  ): Promise<string[]> {
    const open = await this.taskRows.listWaitingOfType(
      ownerId,
      QUESTION_TASK_TYPE,
    );
    const closed: string[] = [];
    for (const question of open) {
      if (connectCardOf(question.input)?.server !== server) continue;
      const outcome = await this.tasks.answer(question.taskId, ownerId, {
        approve: true,
      });
      if (outcome === 'answered') closed.push(question.taskId);
    }
    return closed;
  }

  /**
   * The conversation of the user's open connection card for the server, named by `decision`; `null` for any
   * other id — not a uuid, another's, closed, another kind or another server — and for a card of
   * a conversation he does not see.
   */
  private async cardConversation(
    ownerId: string,
    server: string,
    decision: string | undefined,
  ): Promise<string | null> {
    if (decision === undefined || !z.uuid().safeParse(decision).success)
      return null;
    const question = await this.taskRows.findOwned(decision, ownerId);
    return question?.type === QUESTION_TASK_TYPE &&
      question.status === 'waiting' &&
      connectCardOf(question.input)?.server === server &&
      (await this.conversationRows.root(question.rootId, ownerId)) !== undefined
      ? question.rootId
      : null;
  }

  /**
   * Opens a connection request and gives the authorization address (Flow 2, PKCE `S256`, `resource` — the
   * server's address). A user connects only to an enabled server he is allowed; the admin to his `oauth`
   * server in any status. Otherwise `refused`, and the authorization server gets nothing.
   */
  async begin(input: McpConnectBegin): Promise<McpConnectStart> {
    const conversationId = await this.cardConversation(
      input.ownerId,
      input.server,
      input.decision,
    );
    const fields = {
      ownerId: input.ownerId,
      server: input.server,
      target: input.target,
      decisionId: conversationId === null ? null : input.decision,
    };
    const row = await this.mcpServerRows.find(input.server);
    if (!isOAuthServer(row) || !(await this.mayBegin(input, row))) {
      this.logger.warn('mcp connect refused', {
        ...fields,
        outcome: 'refused',
      });
      return { kind: 'refused', conversationId };
    }
    const { url, metadata, client } = oauthServerOf(row);
    const { authorizationUrl, codeVerifier } = await startAuthorization(
      metadata.issuer,
      {
        metadata,
        clientInformation: client,
        redirectUrl: input.redirectUrl,
        resource: url,
      },
    );
    if (
      checkServerUrl(authorizationUrl, { allowHttp: this.allowHttp }) !== 'ok'
    ) {
      this.logger.warn('mcp connect refused', {
        ...fields,
        outcome: 'refused',
        reason: 'insecure_url',
      });
      return { kind: 'refused', conversationId };
    }
    const { id, state } = this.requests.open({
      ownerId: input.ownerId,
      server: input.server,
      target: input.target,
      conversationId,
      codeVerifier,
      redirectUrl: input.redirectUrl,
      issuer: metadata.issuer,
    });
    authorizationUrl.searchParams.set('state', state);
    this.logger.info('mcp connect begun', {
      ...fields,
      requestId: id,
      outcome: 'redirect',
    });
    return { kind: 'redirect', authorizationUrl };
  }

  /**
   * The return from the authorization server (DC-5, DC-13): the request is taken once and only by its own
   * user; a return at another server's address than the request's, an `error` of the authorization
   * server, a missing or foreign `iss` (checked by the SDK before the code is redeemed), or an admin target
   * without the admin right end it without an exchange. Otherwise
   * the code is exchanged with the PKCE verifier and the account is stored.
   */
  async finish(input: McpConnectReturn): Promise<McpConnectFinish> {
    const request = this.requests.take(input.state, input.ownerId, new Date());
    if (request === undefined) {
      this.logger.warn('mcp connect returned', {
        ownerId: input.ownerId,
        outcome: 'connect_failed',
        reason: 'no_request',
      });
      return { outcome: 'connect_failed', request: null };
    }
    const fields: LogFields = {
      ownerId: request.ownerId,
      server: request.server,
      target: request.target,
      requestId: request.id,
    };
    const ended = (
      outcome: McpConnectOutcome,
      reason?: string,
      details: LogFields = {},
    ): McpConnectFinish => {
      if (outcome === 'connected')
        this.logger.info('mcp connect returned', {
          ...fields,
          ...details,
          outcome,
        });
      else
        this.logger.warn('mcp connect returned', {
          ...fields,
          ...details,
          outcome,
          reason,
        });
      return {
        outcome,
        request: {
          server: request.server,
          target: request.target,
          conversationId: request.conversationId,
        },
      };
    };
    // Each server has its own return address: a code that came back at another server's is not this request's.
    if (input.server !== request.server) {
      return ended('connect_failed', 'server_mismatch', {
        returnedAt: input.server,
      });
    }
    if (input.error !== undefined)
      return ended('connect_failed', `authorization_${input.error}`);
    if (request.target === 'admin' && !input.isAdmin)
      return ended('access_denied', 'not_admin');
    if (input.code === undefined) return ended('connect_failed', 'no_code');
    const row = await this.mcpServerRows.find(request.server);
    if (!isOAuthServer(row)) return ended('connect_failed', 'server_gone');
    const server = oauthServerOf(row);
    if (server.metadata.issuer !== request.issuer)
      return ended('connect_failed', 'issuer_changed');
    const exchanged = await this.exchange(server, request, {
      code: input.code,
      iss: input.iss,
    });
    if (exchanged === undefined)
      return ended('connect_failed', 'exchange_failed');
    const closedCards = await this.db.transaction(async () => {
      await this.mcpAccountRows.upsert({
        ownerId: request.ownerId,
        server: request.server,
        ...exchanged,
      });
      return this.closeConnectCards(request.ownerId, request.server);
    });
    return ended('connected', undefined, { closedCards });
  }

  /**
   * The credentials of a call, read from the database just before it: a shared token from
   * the server row, or the owner's account, refreshed first when it can be and less than 60 seconds of access are
   * left. Without a live connection, or when it ends here, the call gets `auth_required` and is not sent; an
   * unreachable authorization server gives `failure` and the account stays. A server removed
   * meanwhile is `server_gone`; so is a switched-off one for an agent's `call`, while the `admin` reads the
   * tools of a server in any status.
   */
  async credentialsFor(
    server: string,
    ownerId: string,
    use: 'call' | 'admin',
  ): Promise<McpCredentials> {
    const row = await this.mcpServerRows.find(server);
    if (row === undefined || (use === 'call' && !row.enabled)) {
      this.logger.warn('mcp token not issued', {
        server,
        ownerId,
        outcome: 'server_gone',
        use,
      });
      return { kind: 'server_gone' };
    }
    if (row.mode === McpServerModeSchema.enum.shared) {
      const token = row.sharedToken;
      if (token === null)
        throw new Error(`MCP server ${server} has no shared token`);
      rememberSecret(token);
      return {
        kind: 'ready',
        url: row.url,
        auth: { mode: 'shared', token: () => Promise.resolve(token) },
        rejected: async () => {},
      };
    }
    const account = await this.mcpAccountRows.find(server, ownerId);
    if (!isConnected(account)) {
      this.logger.info('mcp token issued', {
        server,
        ownerId,
        outcome: 'auth_required',
        reason: account === undefined ? 'no_account' : 'connection_ended',
        use,
      });
      return { kind: 'auth_required' };
    }
    rememberTokens(account);
    if (row.mode === McpServerModeSchema.enum.token) {
      this.logger.info('mcp token issued', {
        server,
        ownerId,
        outcome: 'issued',
        source: 'personal_token',
        use,
      });
      return this.tokenCredentials(row, account);
    }
    let usable: ConnectedAccount | undefined;
    try {
      usable = await this.usableAccount(row, account);
    } catch (error) {
      const reason = transportFailureReason(error);
      if (reason === undefined) throw error;
      return { kind: 'failure', reason };
    }
    if (usable === undefined) return { kind: 'auth_required' };
    this.logger.info('mcp token issued', {
      server,
      ownerId,
      outcome: 'issued',
      expiresIn: expiresIn(usable.expiresAt),
    });
    return this.oauthCredentials(row, usable);
  }

  /**
   * Removes the user's account on the server, an ended connection too; no account is a success as well. A personal
   * token removed is audited in the same transaction; an ended connection holds none.
   */
  async disconnect(ownerId: string, server: string): Promise<void> {
    const row = await this.mcpServerRows.find(server);
    const removed = await this.db.transaction(async () => {
      const deleted = await this.mcpAccountRows.delete(server, ownerId);
      if (isConnected(deleted) && isTokenServer(row)) {
        await this.audit(
          tokenChanged(ownerId, server, { before: true, after: false }),
        );
      }
      return deleted;
    });
    this.logger.info('mcp account disconnected', {
      ownerId,
      server,
      outcome: removed === undefined ? 'none' : 'removed',
    });
  }

  /**
   * One pass over the connections with a known end, at most `limit` of them, the earliest end first: one whose end
   * has passed ends, one whose end is within 24 hours is warned about. Each is written on its own, so a failure is
   * logged and leaves the rest. `true` — the batch was full and some connection went through.
   */
  async passDue(limit: number): Promise<boolean> {
    const now = new Date();
    const due = await this.mcpAccountRows.listDue(
      { endedBy: now, warnedBy: warnedBy(now) },
      limit,
    );
    return passDueRows({
      due: due.filter(isConnected),
      limit,
      claim: (account) => {
        rememberTokens(account);
        return this.settleDue(account, now);
      },
      fieldsOf: (account) => ({
        server: account.server,
        ownerId: account.ownerId,
        expiresAt: account.expiresAt?.toISOString() ?? null,
      }),
      logger: this.logger,
      messages: {
        pass: 'mcp connection pass',
        failed: 'mcp connection pass failed',
      },
    });
  }

  /** Names of enabled servers of any mode with at least one tool the gate allows the user, by name (KD-4). */
  async usable(ownerId: string): Promise<string[]> {
    return (await this.usableServers(ownerId)).rows.map((row) => row.name);
  }

  /**
   * The servers of `usable` with the names of their tools the gate allows the user, in the server's
   * list order (deep-agents KD-3, DC-7); none for a disabled user. A tool only a widget calls is left out: these
   * names reach the model (chat-forms AC-05.6).
   */
  async usableTools(ownerId: string): Promise<UsableMcpServer[]> {
    const { rows, access } = await this.usableServers(ownerId);
    return rows.map((row) => ({
      server: row.name,
      tools: allowedServerTools(row, access)
        .filter(isModelVisible)
        .map((tool) => tool.tool),
    }));
  }

  /** Enabled servers of any mode the user may use, by name, with the gate's answer; none for a disabled user. */
  private async usableServers(
    ownerId: string,
  ): Promise<{ rows: McpServerRow[]; access: ToolAccess }> {
    const access = await this.access.tools(ownerId);
    if (access.kind === 'owner_disabled') return { rows: [], access };
    const rows = (await this.mcpServerRows.list()).filter((row) =>
      usableServer(row, access),
    );
    return { rows, access };
  }

  /** The admin connects his `oauth` server in any status; a user only one he may use (`connections`' rule). */
  private async mayBegin(
    input: McpConnectBegin,
    row: McpServerRow,
  ): Promise<boolean> {
    if (input.target === 'admin') return true;
    return usableServer(row, await this.access.tools(input.ownerId));
  }

  /** Tokens for the code, or `undefined` when the authorization server or the network refused the exchange. */
  private async exchange(
    server: OAuthServer,
    request: ConnectRequest,
    returned: { readonly code: string; readonly iss: string | undefined },
  ): Promise<McpTokens | undefined> {
    try {
      const tokens = await exchangeAuthorization(server.metadata.issuer, {
        metadata: server.metadata,
        clientInformation: server.client,
        authorizationCode: returned.code,
        ...(returned.iss === undefined ? {} : { iss: returned.iss }),
        codeVerifier: request.codeVerifier,
        redirectUri: request.redirectUrl,
        resource: server.url,
        fetchFn: deadlineFetch(this.callTimeoutMs),
      });
      return tokensOf(tokens, new Date());
    } catch (error) {
      if (!isExchangeFailure(error)) throw error;
      this.logger.warn('mcp code exchange failed', {
        ownerId: request.ownerId,
        server: request.server,
        requestId: request.id,
        error: failureName(error),
      });
      return undefined;
    }
  }

  /** The owner's account on the server while it holds a token, its tokens registered as secrets. */
  private async liveAccount(
    server: string,
    ownerId: string,
  ): Promise<ConnectedAccount | undefined> {
    const account = await this.mcpAccountRows.find(server, ownerId);
    if (!isConnected(account)) return undefined;
    rememberTokens(account);
    return account;
  }

  /**
   * The `oauth` account a call goes out with, or `undefined` when the connection has ended. One without a refresh
   * token is sent as it is up to its very end; after its known end the connection ends here.
   */
  private async usableAccount(
    server: McpServerRow,
    account: ConnectedAccount,
  ): Promise<ConnectedAccount | undefined> {
    if (passedEnd(account, new Date()) !== null)
      return this.endOrCurrent(server, account, 'expired');
    if (account.refreshToken !== null && expiresSoon(account))
      return this.refresh(server, account);
    return account;
  }

  /**
   * An `oauth` call's auth: the token sent is the one read for this call; a 401 refreshes it once through
   * the same one-at-a-time refresh. An ended connection makes `onUnauthorized` throw `UnauthorizedError`, which the
   * client maps to `auth_required`; an unreachable authorization server rethrows its transport error.
   */
  private oauthCredentials(
    server: McpServerRow,
    account: ConnectedAccount,
  ): McpCredentials {
    /** `undefined` once the refresh found the connection ended or gone. */
    let current: ConnectedAccount | undefined = account;
    return {
      kind: 'ready',
      url: server.url,
      auth: {
        mode: 'oauth',
        token: () => Promise.resolve(current?.accessToken),
        onUnauthorized: async () => {
          if (current !== undefined)
            current = await this.refresh(server, current);
          if (current === undefined)
            throw new UnauthorizedError(
              `The connection to MCP server ${server.name} has ended`,
            );
        },
      },
      rejected: async () => {
        if (current !== undefined)
          await this.end(server, current, 'unauthorized');
      },
    };
  }

  /** A `token` call's auth: the user's token as stored, never refreshed; a 401 ends the connection. */
  private tokenCredentials(
    server: McpServerRow,
    account: ConnectedAccount,
  ): McpCredentials {
    return {
      kind: 'ready',
      url: server.url,
      auth: {
        mode: 'token',
        token: () => Promise.resolve(account.accessToken),
      },
      rejected: async () => {
        await this.end(server, account, 'unauthorized');
      },
    };
  }

  /**
   * The one end of a connection: erases its tokens and keeps the time — the known end when it has passed, otherwise
   * now — audits a lost personal token from `system` and tells the owner, in one transaction. The row
   * changes only while it holds the token the caller worked with, so a new connection made meanwhile stays; `false`
   * then.
   */
  private async end(
    server: McpServerRow,
    account: ConnectedAccount,
    reason: EndReason,
  ): Promise<boolean> {
    const now = new Date();
    const told = await this.db.transaction(async () => {
      const changed = await this.mcpAccountRows.update(account, {
        accessToken: null,
        refreshToken: null,
        expiresAt: passedEnd(account, now) ?? now,
        expiryWarning: null,
      });
      if (!changed) return undefined;
      if (isTokenServer(server)) {
        await this.audit(
          tokenChanged(SYSTEM_ACTOR, server.name, {
            before: true,
            after: false,
          }),
        );
      }
      return this.tellOwner(server, account.ownerId, 'ended');
    });
    this.logger.warn('mcp connection end', {
      server: server.name,
      ownerId: account.ownerId,
      reason,
      outcome: told === undefined ? 'changed_meanwhile' : 'ended',
      ...told,
    });
    return told !== undefined;
  }

  /** A connection of the pass: its end when that has passed, otherwise its warning. */
  private async settleDue(account: ConnectedAccount, now: Date): Promise<void> {
    const server = await this.mcpServerRows.find(account.server);
    // A server removed since the batch was read took its accounts with it.
    if (server === undefined) return;
    if (passedEnd(account, now) === null) await this.warn(server, account);
    else await this.end(server, account, 'expired');
  }

  /** Marks the moment of the warning as passed and tells the owner, in one transaction and only once. */
  private async warn(
    server: McpServerRow,
    account: ConnectedAccount,
  ): Promise<void> {
    const told = await this.db.transaction(async () => {
      const changed = await this.mcpAccountRows.passWarning(account);
      if (!changed) return undefined;
      return this.tellOwner(server, account.ownerId, 'ending');
    });
    this.logger.info('mcp connection warning', {
      server: server.name,
      ownerId: account.ownerId,
      expiresAt: account.expiresAt?.toISOString() ?? null,
      outcome: told === undefined ? 'changed_meanwhile' : 'passed',
      ...told,
    });
  }

  /**
   * Sends the owner the notice of his connection, in the transaction open here; nothing when the server is not in
   * his list of connections: switched off, not allowed to him, or he is disabled.
   */
  private async tellOwner(
    server: McpServerRow,
    ownerId: string,
    event: ConnectionEvent,
  ): Promise<Told> {
    if (!usableServer(server, await this.access.tools(ownerId)))
      return { notified: false, schedules: 0 };
    const schedules =
      (await this.schedules.namesByServer(ownerId, [server.name])).get(
        server.name,
      ) ?? [];
    await signalConversation(this.taskRows, {
      ownerId,
      event: {
        type: 'notice',
        data: connectionNotice(server.name, event, schedules),
      },
    });
    return { notified: true, schedules: schedules.length };
  }

  /** Ends the connection; when its row changed meanwhile, gives the account the user has now, if he has one. */
  private async endOrCurrent(
    server: McpServerRow,
    account: ConnectedAccount,
    reason: EndReason,
  ): Promise<ConnectedAccount | undefined> {
    return (await this.end(server, account, reason))
      ? undefined
      : this.liveAccount(server.name, account.ownerId);
  }

  /**
   * The account with a new access token, or `undefined` when the connection has ended. A refresh already running for
   * the same token is joined, not repeated: a rotating authorization server would revoke the whole chain for a
   * reused refresh token.
   */
  private refresh(
    server: McpServerRow,
    stale: ConnectedAccount,
  ): Promise<ConnectedAccount | undefined> {
    const { ownerId } = stale;
    const key = JSON.stringify([server.name, ownerId, stale.accessToken]);
    const running = this.refreshes.get(key);
    if (running !== undefined) {
      this.logger.info('mcp token refresh joined', {
        server: server.name,
        ownerId,
      });
      return running;
    }
    const refresh = this.runRefresh(server, stale).finally(() =>
      this.refreshes.delete(key),
    );
    this.refreshes.set(key, refresh);
    return refresh;
  }

  /**
   * Refreshes only when the stored token is still the stale one; a token stored meanwhile, by another refresh or a
   * new sign-in, is used as is, and late refreshed tokens never replace it. `invalid_grant` or no refresh token end
   * the connection; any other failure propagates and the connection stays. The new tokens are stored before the
   * promise resolves.
   */
  private async runRefresh(
    server: McpServerRow,
    stale: ConnectedAccount,
  ): Promise<ConnectedAccount | undefined> {
    const startedAt = performance.now();
    const fields = { server: server.name, ownerId: stale.ownerId };
    const durationMs = () => Math.round(performance.now() - startedAt);
    const account = await this.liveAccount(server.name, stale.ownerId);
    if (account === undefined) {
      this.logger.info('mcp token refresh', {
        ...fields,
        outcome: 'not_connected',
        durationMs: durationMs(),
      });
      return undefined;
    }
    if (account.accessToken !== stale.accessToken) return account;
    if (account.refreshToken === null)
      return this.endOrCurrent(server, account, 'unauthorized');
    const { url, metadata, client } = oauthServerOf(server);
    let tokens: McpTokens;
    try {
      const refreshed = await refreshAuthorization(metadata.issuer, {
        metadata,
        clientInformation: client,
        refreshToken: account.refreshToken,
        resource: url,
        fetchFn: deadlineFetch(this.callTimeoutMs),
      });
      tokens = tokensOf(refreshed, new Date());
    } catch (error) {
      if (isInvalidGrant(error))
        return this.endOrCurrent(server, account, 'refresh_refused');
      this.logger.warn('mcp token refresh', {
        ...fields,
        outcome: 'failed',
        reason: transportFailureReason(error),
        error: failureName(error),
        durationMs: durationMs(),
      });
      throw error;
    }
    const stored = await this.mcpAccountRows.update(account, tokens);
    this.logger.info('mcp token refresh', {
      ...fields,
      outcome: stored ? 'refreshed' : 'changed_meanwhile',
      expiresIn: expiresIn(tokens.expiresAt),
      durationMs: durationMs(),
    });
    return stored
      ? { ...account, ...tokens }
      : this.liveAccount(server.name, stale.ownerId);
  }
}
