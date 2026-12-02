import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  PushSubscriptionBodySchema,
  PushTestBodySchema,
  type PushKey,
  type PushSubscriptionBody,
  type PushTestBody,
  type PushTestResponse,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { PushService } from './push.service';

/** The device's push routes (attention-push design-server.md, Contract Definitions); all under `SessionGuard`. */
@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  /** 200 `{ publicKey }`; the pair is created on the first call. */
  @Get('key')
  publicKey(): Promise<PushKey> {
    return this.push.publicKey();
  }

  /** 204; the browser's subscription under the employee of `req.user`. 400 VALIDATION_FAILED — an endpoint off the list. */
  @Put('subscription')
  @HttpCode(204)
  saveSubscription(
    @Body(new ZodValidationPipe(PushSubscriptionBodySchema))
    body: PushSubscriptionBody,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    return this.push.saveSubscription(req.user.id, body);
  }

  /** 200 `{ outcome }` of the test notification to this endpoint of the employee. */
  @Post('test')
  @HttpCode(200)
  async sendTest(
    @Body(new ZodValidationPipe(PushTestBodySchema)) body: PushTestBody,
    @Req() req: AuthedRequest,
  ): Promise<PushTestResponse> {
    return { outcome: await this.push.sendTest(req.user.id, body.endpoint) };
  }
}
