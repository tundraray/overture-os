import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import type { ModelCallPurpose, ModelPrice } from '@overture-os/contracts';
import { RuntimeModelCallsRepository } from '@overture-os/db';

import { RUNTIME_LOGGER } from '../runtime.tokens';

import { callCostUsd, type CallUsage } from './model-cost';
import { monthWindowUtc } from './month';

/** One finished model call as the caller reports it. */
export interface ModelCallRecord {
  /** The user whose spend it is; `null` for the platform's own call, which no user's month counts. */
  ownerId: string | null;
  /** The task that made the call; absent for a call outside a task. */
  taskId?: string;
  /** `<provider/model>`, an id of the model catalogue. */
  model: string;
  /** The model's price that came with the access verdict for this call. */
  price: ModelPrice;
  usage: CallUsage;
  purpose: ModelCallPurpose;
}

/**
 * The token ledger (Invariant 8): one row per finished model call, priced
 * at the price the call carries (the runtime keeps no price table). It only records —
 * nothing is reserved or refused for budget. A row is written by its own short statement outside
 * fencing, since the money is spent even when the step is lost, and rows outlive the deletion of
 * their task tree.
 */
@Injectable()
export class TokenLedger {
  private readonly logger: Logger;

  constructor(
    @Inject(RuntimeModelCallsRepository)
    private readonly rows: RuntimeModelCallsRepository,
    @Inject(RUNTIME_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'ledger' });
  }

  /** Records a finished call at the price of its record; returns the call's id. */
  async record(call: ModelCallRecord): Promise<string> {
    const costUsd = callCostUsd(call.price, call.usage);
    const callId = randomUUID();

    await this.rows.insert({
      callId,
      ownerId: call.ownerId,
      taskId: call.taskId ?? null,
      model: call.model,
      inputTokens: call.usage.inputTokens,
      outputTokens: call.usage.outputTokens,
      cacheReadTokens: call.usage.cacheReadTokens,
      cacheWriteTokens: call.usage.cacheWriteTokens,
      costUsd,
      purpose: call.purpose,
      calledAt: new Date(),
    });

    this.logger.info('model call recorded', {
      callId,
      ownerId: call.ownerId,
      taskId: call.taskId,
      model: call.model,
      purpose: call.purpose,
      ...call.usage,
      costUsd,
    });

    return callId;
  }

  /**
   * Spend of the owner in USD over the month `YYYY-MM`: calls with `called_at` in
   * `[start of the month UTC, start of the next)`. An empty month gives zero.
   */
  async monthSpend(ownerId: string, month: string): Promise<number> {
    return Number(await this.rows.sumOwned(ownerId, monthWindowUtc(month)));
  }

  /**
   * Spend of the owner over the month `YYYY-MM` split by model, in the window of
   * {@link monthSpend}: model -> USD. A model with no call in the month is absent.
   */
  async monthSpendByModel(
    ownerId: string,
    month: string,
  ): Promise<ReadonlyMap<string, number>> {
    const spent = await this.rows.sumOwnedByModel(
      ownerId,
      monthWindowUtc(month),
    );

    return new Map(spent.map((row) => [row.model, Number(row.costUsd)]));
  }
}
