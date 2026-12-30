import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';

import type { DesktopAddress } from '@overture-os/agents';
import type { CliTurnEventsResponse } from '@overture-os/contracts';

import { DesktopSession } from './desktop-session.decorator';
import { DesktopTurns } from './desktop-turns';

/** The events of the CLI turns the desktop app runs. */
@Controller('desktop/turns')
export class DesktopTurnsController {
  constructor(private readonly turns: DesktopTurns) {}

  /** The body is checked by the turn's step holder: one that breaks the contract also ends the turn. */
  @HttpCode(200)
  @Post(':turnId/events')
  events(
    @DesktopSession() address: DesktopAddress,
    @Param('turnId') turnId: string,
    @Body() body: unknown,
  ): Promise<CliTurnEventsResponse> {
    return this.turns.take(address, turnId, body);
  }
}
