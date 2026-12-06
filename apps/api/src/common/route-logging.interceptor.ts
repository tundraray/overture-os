import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PATH_METADATA, SSE_METADATA } from '@nestjs/common/constants';
import { AgentsError, type StartRefusalDetail } from '@overture-os/agents';
import { LOGGER, type LogFields, type Logger } from '@overture-os/common';
import type {
  StartRefusedError,
  ThreadsErrorCode,
} from '@overture-os/contracts';
import { RuntimeError } from '@overture-os/runtime';
import { catchError, type Observable, tap, throwError } from 'rxjs';
import type { z } from 'zod';
import type { AuthedRequest } from '../identity/auth-user';
import { httpError, httpErrorWith } from './api-error';

const ROUTE_REQUEST = 'route_request';
const ROUTE_OUTCOME = 'route_outcome';
const NO_ROUTE_LOG = 'no_route_log';
const PACKAGE_ERRORS = 'route_package_errors';

/**
 * The not-found codes a route answers with; a runtime `TASK_NOT_FOUND` and an agents `AGENT_NOT_FOUND`
 * become the route's own one.
 */
type NotFoundCode = Extract<
  ThreadsErrorCode,
  | 'THREAD_NOT_FOUND'
  | 'AGENT_NOT_FOUND'
  | 'RUN_NOT_FOUND'
  | 'DECISION_NOT_FOUND'
  | 'SECTION_NOT_FOUND'
>;

/**
 * The request fields of a route's record, written on every record — answered, refused and failed: read from the raw
 * body and query, which a refused request may not have passed its schema, so the reader takes them through
 * `safeParse` and never throws. Ids, counts and lengths only, never a text of the employee.
 */
export const RouteRequest = (
  requestOf: (body: unknown, query: unknown) => LogFields,
): MethodDecorator => SetMetadata(ROUTE_REQUEST, requestOf);

/** The fields `fieldsOf` reads from a raw body or query that passes `schema`; none from one that does not. */
export function validFields<S extends z.ZodType>(
  schema: S,
  value: unknown,
  fieldsOf: (data: z.output<S>) => LogFields,
): LogFields {
  const parsed = schema.safeParse(value);
  return parsed.success ? fieldsOf(parsed.data) : {};
}

/** The outcome fields of a route's record, read from its result and written only when the route answered. */
export const RouteOutcome = <T>(
  outcomeOf: (result: T) => LogFields,
): MethodDecorator => SetMetadata(ROUTE_OUTCOME, outcomeOf);

/** A route polled so often that a record per request would flood the log (`GET /health`): it writes none. */
export const NoRouteLog = (): MethodDecorator =>
  SetMetadata(NO_ROUTE_LOG, true);

/**
 * The routes of a controller (or one route) that call the agents and the runtime packages: their expected refusals
 * become the API's codes, a package's not-found becomes `notFound`, anything else a bare 500.
 */
export const PackageErrors = (
  notFound: NotFoundCode = 'AGENT_NOT_FOUND',
): ClassDecorator & MethodDecorator => SetMetadata(PACKAGE_ERRORS, notFound);

/** The code of an expected refusal of a package, or `undefined` for anything else. */
function codeOf(
  error: unknown,
  notFound: NotFoundCode,
): ThreadsErrorCode | undefined {
  if (error instanceof AgentsError) {
    switch (error.code) {
      // A tree deleted mid-read of a conversation is the conversation missing (Flow 6).
      case 'AGENT_NOT_FOUND':
        return notFound;
      case 'NOT_FINISHED':
      case 'INVALID_ARGUMENTS':
      case 'RUN_NOT_FOUND':
      case 'RETRY_NOT_AVAILABLE':
      case 'COMPACT_NOT_AVAILABLE':
        return error.code;
      default:
        return undefined;
    }
  }
  if (error instanceof RuntimeError) {
    switch (error.code) {
      case 'TASK_NOT_FOUND':
        return notFound;
      case 'PARENT_FINISHED':
        return error.code;
      default:
        return undefined;
    }
  }
  return undefined;
}

/**
 * 409 START_REFUSED of the first message and of a restart (design-runtime.md, Error handling): the
 * reason — a model refusal, `model_not_configured` or a provider refusal (`provider_missing`,
 * `provider_disabled`, `provider_key_missing`) — and the refused model, `null` on
 * `record_unavailable` and `model_not_configured`.
 */
function startRefused(refusal: StartRefusalDetail): HttpException {
  return httpErrorWith('START_REFUSED', {
    reason: refusal.reason,
    model: refusal.model,
  } satisfies Pick<StartRefusedError, 'reason' | 'model'>);
}

/**
 * Translates any error of a package-calling route into its HTTP answer: an `HttpException` (validation, cursor, the
 * service's own codes) as is, a refused start into 409 START_REFUSED with its reason and model, an expected refusal of
 * `agents` or `runtime` into its code with a constant message, anything else into a bare 500 with neither text nor
 * stack (the record holds the original error in the field `error`).
 */
function packageErrorAnswer(
  error: unknown,
  notFound: NotFoundCode,
): HttpException {
  if (error instanceof HttpException) return error;
  if (
    error instanceof AgentsError &&
    error.code === 'START_REFUSED' &&
    error.refusal !== null
  ) {
    return startRefused(error.refusal);
  }
  const code = codeOf(error, notFound);
  return code === undefined
    ? new InternalServerErrorException()
    : httpError(code);
}

/** `GET /threads/:threadId`: the method and the paths of the controller and the handler, without the global prefix. */
function routeOf(context: ExecutionContext, method: string): string {
  const paths = [
    Reflect.getMetadata(PATH_METADATA, context.getClass()) as unknown,
    Reflect.getMetadata(PATH_METADATA, context.getHandler()) as unknown,
  ]
    .flatMap((path) => (typeof path === 'string' ? [path] : []))
    .map((path) => path.replace(/^\/+|\/+$/g, ''))
    .filter((path) => path !== '');
  return `${method} /${paths.join('/')}`;
}

/**
 * One log record per request of every controller (logging.md): the route, the employee, the path's parameters, the
 * fields of `@RouteRequest`, the outcome with the fields of `@RouteOutcome`, `durationMs`. An SSE stream (`@Sse()`)
 * and a `@NoRouteLog()` route pass straight through: the stream logs its own connect and disconnect. An answer below 500 is `info` with its `status` and
 * `errorCode`; anything else is `error` with the `status` and the original error in `error`. On a route marked
 * `@PackageErrors` the error leaves as its HTTP answer (`packageErrorAnswer`); elsewhere it leaves as it came.
 */
@Injectable()
export class RouteLoggingInterceptor implements NestInterceptor {
  private readonly logger: Logger;

  constructor(
    private readonly reflector: Reflector,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'api.route' });
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = context.getHandler();
    if (
      context.getType() !== 'http' ||
      this.reflector.get<boolean | undefined>(SSE_METADATA, handler) === true ||
      this.reflector.get<boolean | undefined>(NO_ROUTE_LOG, handler) === true
    )
      return next.handle();
    const startedAt = Date.now();
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const targets = [handler, context.getClass()];
    const requestOf = this.reflector.get<
      ((body: unknown, query: unknown) => LogFields) | undefined
    >(ROUTE_REQUEST, handler);
    const outcomeOf = this.reflector.get<
      ((result: unknown) => LogFields) | undefined
    >(ROUTE_OUTCOME, handler);
    const notFound = this.reflector.getAllAndOverride<NotFoundCode | undefined>(
      PACKAGE_ERRORS,
      targets,
    );
    const fields = {
      route: routeOf(context, req.method),
      ownerId: req.user?.id ?? null,
      ...(req.params as Record<string, string>),
      ...requestOf?.(req.body, req.query),
    };
    return next.handle().pipe(
      tap((result) => {
        this.logger.info('route answered', {
          ...fields,
          outcome: 'ok',
          ...outcomeOf?.(result),
          durationMs: Date.now() - startedAt,
        });
      }),
      catchError((error: unknown) => {
        const answer =
          notFound === undefined ? error : packageErrorAnswer(error, notFound);
        this.logAnswer(answer, error, fields, startedAt);
        return throwError(() => answer);
      }),
    );
  }

  private logAnswer(
    answer: unknown,
    error: unknown,
    fields: LogFields,
    startedAt: number,
  ): void {
    const status = answer instanceof HttpException ? answer.getStatus() : 500;
    if (answer instanceof HttpException && status < 500) {
      const body = answer.getResponse();
      this.logger.info('route refused', {
        ...fields,
        outcome: 'refused',
        status,
        errorCode:
          typeof body === 'object' && 'errorCode' in body
            ? body.errorCode
            : undefined,
        durationMs: Date.now() - startedAt,
      });
      return;
    }
    this.logger.error('route failed', {
      ...fields,
      outcome: 'error',
      status,
      durationMs: Date.now() - startedAt,
      error,
    });
  }
}
