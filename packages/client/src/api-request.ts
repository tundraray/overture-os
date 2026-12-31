import type { ZodType } from 'zod';

import {
  AppFunctionFailedErrorSchema,
  AppToolRefusedErrorSchema,
  FileSummarySchema,
  IdentityErrorCode,
  TrainingSkillUnavailableErrorSchema,
  type FileSummary,
  type FormViolation,
  type HistoryQuery,
  type SkillUnavailableReason,
} from '@overture-os/contracts';

import { apiErrorFields } from './api-error';
import { readFilePrefix } from './file-preview';

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ApiRequestInput<T> = {
  path: string;
  method?: ApiMethod;
  body?: unknown;
  /** Response schema; without it the body is not read (204 and other bodiless answers). */
  schema?: ZodType<T>;
};

export type JsonRequest<T> = ApiRequestInput<T> & { schema: ZodType<T> };
export type EmptyRequest = ApiRequestInput<never> & { schema?: undefined };

export function requestBody(
  body: unknown,
): Pick<RequestInit, 'headers' | 'body'> {
  if (body === undefined || body instanceof FormData) return { body };

  return {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function fileUpload(file: File) {
  const body = new FormData();
  body.append('file', file);
  return {
    method: 'POST' as const,
    path: '/api/files',
    body,
    schema: FileSummarySchema,
  };
}

export function historyQuery({ beforeSeq, afterSeq }: HistoryQuery): string {
  const params = new URLSearchParams();
  if (beforeSeq !== undefined) params.set('beforeSeq', `${beforeSeq}`);
  if (afterSeq !== undefined) params.set('afterSeq', `${afterSeq}`);

  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

export type ApiRequestErrorKind =
  'not_found' | 'invalid_response' | 'http' | 'network';

export class ApiRequestError extends Error {
  readonly kind: ApiRequestErrorKind;
  readonly method: ApiMethod;
  /** Request path without the query string. */
  readonly path: string;
  readonly status?: number;
  /** `errorCode` of the API error body, when the body is an ApiError that carries one. */
  readonly code?: string;
  /** `reason` of the API error body, when present. */
  readonly reason?: string;
  /** `model` of the error body when it has one: the refused model of START_REFUSED or MODEL_DEFAULT_INVALID. */
  readonly model?: string | null;
  /** The running test run of a 409 `TEST_RUN_RUNNING`: the id and title of the conversation it is in. */
  readonly testRun?: { id: string; title: string };
  /** The size limit, in megabytes, of a 413 `FILE_TOO_LARGE` or `IMPORT_FILE_TOO_LARGE` and a 422 `EXPORT_TOO_LARGE`. */
  readonly limitMb?: number;
  /** The file inside an export file that is over the limit, of a 413 `IMPORT_FILE_TOO_LARGE`. */
  readonly fileName?: string;
  /** The violations by the id of a step or a field, of a 400 `answers_invalid`. */
  readonly violations?: FormViolation[];
  /** The refused call `mcp__<server>__<tool>` of a 409 `MCP_APP_REFUSED`. */
  readonly tool?: string;
  /** The script's message of a 422 `APP_FUNCTION_FAILED`, `null` when the reason carries none. */
  readonly text?: string | null;
  /** The run's time limit in seconds of a 422 `APP_FUNCTION_FAILED`. */
  readonly timeoutSeconds?: number;
  /** The skill that stopped an activation, of a 409 `TRAINING_SKILL_UNAVAILABLE`, and why. */
  readonly unavailableSkill?: { name: string; reason: SkillUnavailableReason };

  constructor({
    kind,
    method,
    path,
    bodyMessage,
    ...details
  }: ApiRequestErrorInit) {
    const { status, code } = details;

    super(
      bodyMessage ??
        `API request failed: ${kind}${status === undefined ? '' : ` (${status})`}${code === undefined ? '' : ` ${code}`}`,
    );

    this.name = 'ApiRequestError';
    this.kind = kind;
    this.method = method;
    this.path = path;
    Object.assign(this, details);
  }
}

/** The error's own fields; `bodyMessage`, the `message` of the API error body, replaces the classification text. */
type ApiRequestErrorInit = Omit<ApiRequestError, keyof Error> & {
  bodyMessage?: string;
};

export const isApiRequestError = (value: unknown): value is ApiRequestError =>
  value instanceof ApiRequestError;

/** Log-safe description of a failure: classification only, never request or response bodies. */
export const describeApiError = (
  error: unknown,
): {
  kind: ApiRequestErrorKind | 'unknown';
  method: ApiMethod | undefined;
  path: string | undefined;
  status: number | undefined;
  code: string | undefined;
  reason: string | undefined;
} =>
  isApiRequestError(error)
    ? {
        kind: error.kind,
        method: error.method,
        path: error.path,
        status: error.status,
        code: error.code,
        reason: error.reason,
      }
    : {
        kind: 'unknown',
        method: undefined,
        path: undefined,
        status: undefined,
        code: undefined,
        reason: undefined,
      };

export type UnauthorizedHandler = (code: string | undefined) => void;
export type AdminRequiredHandler = () => void;

export type NotFoundListener = (
  answer: Pick<ApiRequestError, 'path' | 'code'>,
) => void;

const notFoundListeners = new Set<NotFoundListener>();
let unauthorizedHandler: UnauthorizedHandler | null = null;
let adminRequiredHandler: AdminRequiredHandler | null = null;

/** Every 401 goes to this handler with its `errorCode` before the caller gets the error; `null` removes it. */
export function setUnauthorizedHandler(
  handler: UnauthorizedHandler | null,
): void {
  unauthorizedHandler = handler;
}

/** Every 403 `ADMIN_REQUIRED` goes to this handler before the caller gets the error; `null` removes it. */
export function setAdminRequiredHandler(
  handler: AdminRequiredHandler | null,
): void {
  adminRequiredHandler = handler;
}

/** Hears every 404 with its path and `errorCode` before the caller gets the error; the returned call ends it. */
export function onNotFound(listener: NotFoundListener): () => void {
  notFoundListeners.add(listener);
  return () => void notFoundListeners.delete(listener);
}

/**
 * The page's client of the API: session cookie, JSON body, schema-checked answer. A `FormData` body goes as it is, with
 * the part boundary from the browser. A conversation file's bytes go through `uploadFile`,
 * `readFileBytes` and `downloadFile` below, which share its error building.
 */
export function apiRequest<T>(input: JsonRequest<T>): Promise<T>;
export function apiRequest(input: EmptyRequest): Promise<void>;

export async function apiRequest<T>({
  path,
  method = 'GET',
  body,
  schema,
}: ApiRequestInput<T>): Promise<T | void> {
  const where = { method, path: path.split('?')[0] };
  let response: Response;

  try {
    response = await fetch(path, {
      method,
      credentials: 'include',
      ...requestBody(body),
    });
  } catch {
    throw new ApiRequestError({ kind: 'network', ...where });
  }

  if (!response.ok) {
    throw failureOf(response.status, await bodyOf(response), where);
  }
  if (schema === undefined) return;

  let data: unknown;

  try {
    data = await response.json();
  } catch {
    throw new ApiRequestError({
      kind: 'invalid_response',
      ...where,
      status: response.status,
    });
  }

  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ApiRequestError({
      kind: 'invalid_response',
      ...where,
      status: response.status,
    });
  }

  return result.data;
}

/**
 * The error of a failed answer from its status and parsed body. The answers every caller shares — 401, 403
 * `ADMIN_REQUIRED` and 404 — go to their handlers first.
 */
function failureOf(
  status: number,
  data: unknown,
  where: { method: ApiMethod; path: string },
): ApiRequestError {
  const details = errorDetailsOf(data);
  if (status === 401) {
    unauthorizedHandler?.(details.code);
  } else if (
    status === 403 &&
    details.code === IdentityErrorCode.ADMIN_REQUIRED
  ) {
    adminRequiredHandler?.();
  } else if (status === 404) {
    for (const listener of notFoundListeners) {
      listener({ path: where.path, code: details.code });
    }
  }

  return new ApiRequestError({
    kind: status === 404 ? 'not_found' : 'http',
    ...where,
    status,
    ...details,
  });
}

/** The parsed JSON body of an error answer; `undefined` when it is not JSON, and the status alone classifies it. */
async function bodyOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/**
 * Code, reason and message of an ApiError body, its `model`, running test run, size limit and the file over it, the
 * violations of refused answers, an app call's refused tool or its function's message and time limit, and the skill
 * that stopped an activation when the body has them; a body that is not an ApiError has none.
 */
function errorDetailsOf(
  data: unknown,
): Omit<ApiRequestErrorInit, 'kind' | 'method' | 'path' | 'status'> {
  const fields = apiErrorFields(data);
  if (!fields) return {};

  const toolRefused = AppToolRefusedErrorSchema.safeParse(data);
  const functionFailed = AppFunctionFailedErrorSchema.safeParse(data);
  const skillUnavailable = TrainingSkillUnavailableErrorSchema.safeParse(data);
  return {
    ...fields,
    ...(toolRefused.success ? { tool: toolRefused.data.tool } : {}),
    ...(functionFailed.success
      ? {
          text: functionFailed.data.text,
          timeoutSeconds: functionFailed.data.timeoutSeconds,
        }
      : {}),
    ...(skillUnavailable.success
      ? {
          unavailableSkill: {
            name: skillUnavailable.data.skill,
            reason: skillUnavailable.data.reason,
          },
        }
      : {}),
  };
}

type UploadFileInput = {
  file: File;
  /** Aborting it cancels the upload: the promise rejects with an `AbortError`, which is not a failure. */
  signal: AbortSignal;
  /** The share of the body sent, 0–100. */
  onProgress: (percent: number) => void;
  headers?: Record<string, string>;
};

const isOk = (status: number): boolean => status >= 200 && status < 300;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * POST /api/files with the file as the `multipart/form-data` part `file`. An
 * `XMLHttpRequest`, not `fetch`: only it reports how much of the body went. Errors are `ApiRequestError`s from the
 * same body parsing and shared 401 and 403 handlers as `apiRequest`; a 413 `FILE_TOO_LARGE` carries `limitMb`.
 */
export function uploadFile({
  file,
  signal,
  onProgress,
  headers = {},
}: UploadFileInput): Promise<FileSummary> {
  const { body, schema, ...where } = fileUpload(file);
  return new Promise((resolve, reject) => {
    const cancelled = () =>
      reject(new DOMException('The upload was cancelled', 'AbortError'));

    if (signal.aborted) {
      cancelled();
      return;
    }

    const request = new XMLHttpRequest();
    request.open(where.method, where.path);
    request.withCredentials = true;

    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }

    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });

    request.addEventListener('error', () =>
      reject(new ApiRequestError({ kind: 'network', ...where })),
    );

    request.addEventListener('load', () => {
      const { status } = request;
      const data = parseJson(request.responseText);
      if (!isOk(status)) {
        reject(failureOf(status, data, where));
        return;
      }

      const result = schema.safeParse(data);
      if (result.success) {
        resolve(result.data);
      } else {
        reject(
          new ApiRequestError({ kind: 'invalid_response', ...where, status }),
        );
      }
    });

    signal.addEventListener(
      'abort',
      () => {
        request.abort();
        cancelled();
      },
      { once: true },
    );

    request.send(body);
  });
}

/** The rejection of a cancelled `uploadFile`: the user took the file back, nothing failed. */
export const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

/**
 * GET of a file's bytes: the one `fetch` of a file's bytes. Without `limit` it reads the whole
 * body; with it, it reads chunks until it holds `limit` bytes, cancels the rest of the transfer and returns exactly
 * the first `limit` bytes — the route ignores `Range`, so the stream is cut here. Errors are `ApiRequestError`s, as
 * `apiRequest` gives.
 */
export async function readFileBytes({
  path,
  limit,
}: {
  path: string;
  limit?: number;
}): Promise<Uint8Array<ArrayBuffer>> {
  const where = { method: 'GET' as const, path };

  try {
    const response = await fetch(path, { credentials: 'include' });
    if (!response.ok) {
      throw failureOf(response.status, await bodyOf(response), where);
    }
    if (limit === undefined || response.body === null) {
      return new Uint8Array(await response.arrayBuffer());
    }

    return await readFilePrefix(response.body, limit);
  } catch (error) {
    if (isApiRequestError(error)) throw error;

    throw new ApiRequestError({ kind: 'network', ...where });
  }
}

/** How long a downloaded file's object URL lives. */
const OBJECT_URL_LIFETIME_MS = 5000;

/**
 * A file's bytes, saved by the browser under `name`: read by `readFileBytes` into a `Blob`
 * rather than a link with `download`, so a failure reaches the screen.
 */
export async function downloadFile({
  path,
  name,
}: {
  path: string;
  name: string;
}): Promise<void> {
  saveBlob(new Blob([await readFileBytes({ path })]), name);
}

/** Has the browser save `blob` as a file called `name`. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers read the object URL after the click returns: it is revoked once the download has surely started.
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}
