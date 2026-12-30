import { Module } from '@nestjs/common';

import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  CLI_ACCESS,
  CLI_TURNS,
  LOCAL_ACTIONS,
  ON_TEXT_DELTA,
  RECORD_LIBRARY,
  type AccessAudit,
  type OnTextDelta,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import { Db, RuntimeTasksRepository } from '@overture-os/db';
import { CLOCK, type Clock } from '@overture-os/runtime';

import { AccessModule } from '../access/access.module';
import { AccessService } from '../access/access.service';
import { AuditLog } from '../audit/audit-log';
import { CliAccessService } from '../chat/cli/cli-access.service';
import { DesktopActions } from '../desktop/desktop-actions';
import { DesktopTurns } from '../desktop/desktop-turns';
import { DesktopModule } from '../desktop/desktop.module';
import { LibraryModule } from '../library/library.module';
import { LibraryService } from '../library/library.service';

import { AGENT_TEXT_DELTA_CHANNEL, DeltaPublisher } from './delta-publisher';

/**
 * The agents' audit hook (design-access.md KD-6; agent-harness design-core.md KD-6): an `access_denied` or
 * `tool_call_refused` record, as is, by its own insert, outside any transaction. A failed write is logged with
 * the record's ids, never its content, and thrown, so the step that refused is repeated (plan Notes 3) — a refusal is never left out of
 * the audit silently. A `mcp_token_changed` record joins the transaction that changes the token
 * (personal-token KD-5), a `conversation_grant` record the one that changes the conversation's permission, a
 * `plugin_action_call` record the one that closes the call, and a `training_start` record the one that starts the
 * trainer: the change and its record commit or roll back together.
 */
function accessAudit(db: Db, auditLog: AuditLog, logger: Logger): AccessAudit {
  return async (entry) => {
    try {
      if (
        entry.kind === 'mcp_token_changed' ||
        entry.kind === 'conversation_grant' ||
        entry.kind === 'plugin_action_call' ||
        entry.kind === 'training_start'
      )
        await auditLog.record(entry);
      else await db.outsideTransaction(() => auditLog.record(entry));
    } catch (error) {
      logger.error('audit record not written', {
        kind: entry.kind,
        actor: entry.actor,
        objectType: entry.objectType,
        objectId: entry.objectId,
        outcome: entry.outcome,
        ...('reason' in entry && { reason: entry.reason }),
        ...(entry.kind === 'plugin_action_call' && {
          callId: entry.after.callId,
          ...entry.after.place,
        }),
        error,
      });
      throw error;
    }
  };
}

/**
 * The ports of the agents package that `apps/api` implements (design-access.md KD-1, KD-6;
 * design-runtime.md; port-module-split.md): `AccessService` as the `AccessGate`, `AuditLog` behind the
 * audit hook, `LibraryService` as the `RecordLibrary` (`LibraryModule` does not import the agents),
 * `DesktopActions` as the `LocalActions`, `DesktopTurns` as the `CliTurns`, `CliAccessService` as the `CliAccess`
 * and the `DeltaPublisher` as the receiver of text parts. The package's module lists this one in its `imports`.
 */
@Module({
  imports: [AccessModule, DesktopModule, LibraryModule],
  providers: [
    { provide: ACCESS_GATE, useExisting: AccessService },
    { provide: RECORD_LIBRARY, useExisting: LibraryService },
    { provide: LOCAL_ACTIONS, useExisting: DesktopActions },
    { provide: CLI_TURNS, useExisting: DesktopTurns },
    CliAccessService,
    { provide: CLI_ACCESS, useExisting: CliAccessService },
    {
      provide: ACCESS_AUDIT,
      useFactory: (db: Db, auditLog: AuditLog, logger: Logger): AccessAudit =>
        accessAudit(db, auditLog, logger.child({ service: 'agents.audit' })),
      inject: [Db, AuditLog, LOGGER],
    },
    {
      provide: DeltaPublisher,
      useFactory: (
        signals: RuntimeTasksRepository,
        clock: Clock,
        logger: Logger,
      ): DeltaPublisher =>
        new DeltaPublisher({
          notify: (part) => signals.notify(AGENT_TEXT_DELTA_CHANNEL, part),
          clock,
          logger: logger.child({ service: 'agents.delta' }),
        }),
      inject: [RuntimeTasksRepository, CLOCK, LOGGER],
    },
    {
      provide: ON_TEXT_DELTA,
      useFactory:
        (publisher: DeltaPublisher): OnTextDelta =>
        (delta) =>
          publisher.publish(delta),
      inject: [DeltaPublisher],
    },
  ],
  exports: [
    ACCESS_GATE,
    RECORD_LIBRARY,
    LOCAL_ACTIONS,
    CLI_TURNS,
    CLI_ACCESS,
    CliAccessService,
    ACCESS_AUDIT,
    ON_TEXT_DELTA,
  ],
})
export class AgentsPortsModule {}
