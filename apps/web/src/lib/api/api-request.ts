import { z, type ZodType } from 'zod';
import {
  AnswersInvalidErrorSchema,
  ApiErrorSchema,
  AppFunctionFailedErrorSchema,
  AppToolRefusedErrorSchema,
  ExportTooLargeErrorSchema,
  FileSummarySchema,
  FileTooLargeErrorSchema,
  IdentityErrorCode,
  ImportFileTooLargeErrorSchema,
  TestRunRunningErrorSchema,
  TrainingSkillUnavailableErrorSchema,
  type FileSummary,
  type FormViolation,
  type SkillUnavailableReason,
} from '@overture-os/contracts';

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ApiRequestErrorKind =
  'not_found' | 'invalid_response' | 'http' | 'network';

type ApiRequestErrorInit = {
  kind: ApiRequestErrorKind;
  method: ApiMethod;
  path: string;
  status?: number;
  /** `errorCode` of the API error body, when the body is an ApiError that carries one. */
  code?: string;
  /** `reason` of the API error body, when present. */
  reason?: string;
  /** `message` of the API error body; replaces the classification text when present. */
  bodyMessage?: string;
  /** `model` of the error body when it has one: the refused model of START_REFUSED or MODEL_DEFAULT_INVALID. */
  model?: string | null;
  /** The running test run of a 409 `TEST_RUN_RUNNING`: the id and title of the conversation it is in. */
  testRun?: { id: string; title: string };
  /** The size limit, in megabytes, of a 413 `FILE_TOO_LARGE` or `IMPORT_FILE_TOO_LARGE` and a 422 `EXPORT_TOO_LARGE`. */
  limitMb?: number;
  /** The file inside an export file that is over the limit, of a 413 `IMPORT_FILE_TOO_LARGE`. */
  fileName?: string;
  /** The violations by the id of a step or a field, of a 400 `answers_invalid` (chat-forms KD-2). */
  violations?: FormViolation[];
  /** The refused call `mcp__<server>__<tool>` of a 409 `MCP_APP_REFUSED`. */
  tool?: string;
  /** The script's message of a 422 `APP_FUNCTION_FAILED`, `null` when the reason carries none. */
  text?: string | null;
  /** The run's time limit in seconds of a 422 `APP_FUNCTION_FAILED`. */
  timeoutSeconds?: number;
  /** The skill that stopped an activation, of a 409 `TRAINING_SKILL_UNAVAILABLE`, and why. */
  unavailableSkill?: { name: string; reason: SkillUnavailableReason };
};

export class ApiRequestError extends Error {
  readonly kind: ApiRequestErrorKind;
  readonly method: ApiMethod;
  /** Request path without the query string. */
  readonly path: string;
  readonly status?: number;
  readonly code?: string;
  readonly reason?: string;
  readonly model?: string | null;
  readonly testRun?: { id: string; title: string };
  readonly limitMb?: number;
  readonly fileName?: string;
  readonly violations?: FormViolation[];
  readonly tool?: string;
  readonly text?: string | null;
  readonly timeoutSeconds?: number;
  readonly unavailableSkill?: { name: string; reason: SkillUnavailableReason };

  constructor({
    kind,
    method,
    path,
    status,
    code,
    reason,
    bodyMessage,
    model,
    testRun,
    limitMb,
    fileName,
    violations,
    tool,
    text,
    timeoutSeconds,
    unavailableSkill,
  }: ApiRequestErrorInit) {
    super(
      bodyMessage ??
        `API request failed: ${kind}${status === undefined ? '' : ` (${status})`}${code === undefined ? '' : ` ${code}`}`,
    );
    this.name = 'ApiRequestError';
    this.kind = kind;
    this.method = method;
    this.path = path;
    this.status = status;
    this.code = code;
    this.reason = reason;
    this.model = model;
    this.testRun = testRun;
    this.limitMb = limitMb;
    this.fileName = fileName;
    this.violations = violations;
    this.tool = tool;
    this.text = text;
    this.timeoutSeconds = timeoutSeconds;
    this.unavailableSkill = unavailableSkill;
  }
}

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

type ApiRequestInput<T> = {
  path: string;
  method?: ApiMethod;
  body?: unknown;
  /** Response schema; without it the body is not read (204 and other bodiless answers). */
  schema?: ZodType<T>;
};

/**
 * The web's client of the API: session cookie, JSON body, schema-checked answer. A `FormData` body goes as it is, with
 * the part boundary from the browser (history-organisation KD-7). A conversation file's bytes go through `uploadFile`,
 * `readFileBytes` and `downloadFile` below, which share its error building.
 */
export function apiRequest<T>(
  input: ApiRequestInput<T> & { schema: ZodType<T> },
): Promise<T>;
export function apiRequest(
  input: ApiRequestInput<never> & { schema?: undefined },
): Promise<void>;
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
      headers:
        body === undefined || body instanceof FormData
          ? undefined
          : { 'content-type': 'application/json' },
      body:
        body === undefined || body instanceof FormData
          ? body
          : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError({ kind: 'network', ...where });
  }
  if (!response.ok)
    throw failureOf(response.status, await bodyOf(response), where);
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
 * The error of a failed answer from its status and parsed body. The answers every caller shares — 401 and 403
 * `ADMIN_REQUIRED` — go to their one handler per web first.
 */
function failureOf(
  status: number,
  data: unknown,
  where: { method: ApiMethod; path: string },
): ApiRequestError {
  const details = errorDetailsOf(data);
  if (status === 401) unauthorizedHandler?.(details.code);
  else if (status === 403 && details.code === IdentityErrorCode.ADMIN_REQUIRED)
    adminRequiredHandler?.();
  return new ApiRequestError({
    kind: status === 404 ? 'not_found' : 'http',
    ...where,
    status,
    ...details,
  });
}

/** `model` of an error body: START_REFUSED (`null` when not by model) and MODEL_DEFAULT_INVALID carry it. */
const ErrorModelSchema = z.object({ model: z.string().nullable() });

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
  const result = ApiErrorSchema.safeParse(data);
  if (!result.success) return {};
  const { errorCode, reason, message } = result.data;
  const model = ErrorModelSchema.safeParse(data);
  const running = TestRunRunningErrorSchema.safeParse(data);
  const answersInvalid = AnswersInvalidErrorSchema.safeParse(data);
  const toolRefused = AppToolRefusedErrorSchema.safeParse(data);
  const functionFailed = AppFunctionFailedErrorSchema.safeParse(data);
  const skillUnavailable = TrainingSkillUnavailableErrorSchema.safeParse(data);
  const tooLarge = z
    .union([
      FileTooLargeErrorSchema,
      ExportTooLargeErrorSchema,
      ImportFileTooLargeErrorSchema,
    ])
    .safeParse(data);
  return {
    code: errorCode,
    reason,
    bodyMessage: Array.isArray(message) ? message.join('; ') : message,
    ...(model.success ? { model: model.data.model } : {}),
    ...(running.success
      ? {
          testRun: {
            id: running.data.threadId,
            title: running.data.threadTitle,
          },
        }
      : {}),
    ...(tooLarge.success ? { limitMb: tooLarge.data.limitMb } : {}),
    ...(tooLarge.success && 'fileName' in tooLarge.data
      ? { fileName: tooLarge.data.fileName }
      : {}),
    ...(answersInvalid.success
      ? { violations: answersInvalid.data.violations }
      : {}),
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

const FILES_PATH = '/api/files';

type UploadFileInput = {
  file: File;
  /** Aborting it cancels the upload: the promise rejects with an `AbortError`, which is not a failure. */
  signal: AbortSignal;
  /** The share of the body sent, 0–100. */
  onProgress: (percent: number) => void;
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
 * POST /api/files with the file as the `multipart/form-data` part `file` (conversation-files KD-4). An
 * `XMLHttpRequest`, not `fetch`: only it reports how much of the body went. Errors are `ApiRequestError`s from the
 * same body parsing and shared 401 and 403 handlers as `apiRequest`; a 413 `FILE_TOO_LARGE` carries `limitMb`.
 */
export function uploadFile({
  file,
  signal,
  onProgress,
}: UploadFileInput): Promise<FileSummary> {
  const where = { method: 'POST' as const, path: FILES_PATH };
  return new Promise((resolve, reject) => {
    const cancelled = () =>
      reject(new DOMException('The upload was cancelled', 'AbortError'));
    if (signal.aborted) {
      cancelled();
      return;
    }
    const request = new XMLHttpRequest();
    request.open('POST', FILES_PATH);
    request.withCredentials = true;
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && event.total > 0)
        onProgress(Math.round((event.loaded / event.total) * 100));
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
      const result = FileSummarySchema.safeParse(data);
      if (result.success) resolve(result.data);
      else
        reject(
          new ApiRequestError({ kind: 'invalid_response', ...where, status }),
        );
    });
    signal.addEventListener(
      'abort',
      () => {
        request.abort();
        cancelled();
      },
      { once: true },
    );
    const body = new FormData();
    body.append('file', file);
    request.send(body);
  });
}

/** The rejection of a cancelled `uploadFile`: the user took the file back, nothing failed. */
export const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

/**
 * GET of a file's bytes (file-preview KD-3): the one `fetch` of a file's bytes. Without `limit` it reads the whole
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
    if (!response.ok)
      throw failureOf(response.status, await bodyOf(response), where);
    if (limit === undefined || response.body === null)
      return new Uint8Array(await response.arrayBuffer());
    return await readUpTo(response.body, limit);
  } catch (error) {
    if (isApiRequestError(error)) throw error;
    throw new ApiRequestError({ kind: 'network', ...where });
  }
}

/** The first `limit` bytes of the stream; a stream that goes on past them is cancelled. */
async function readUpTo(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  // The bytes held are final: the cancel stops the transfer, and its completion is not waited for — a fetch layer may
  // settle it only when the source closes.
  if (total >= limit) void reader.cancel();
  const bytes = new Uint8Array(Math.min(total, limit));
  let at = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.byteLength - at);
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

/** How long a downloaded file's object URL lives. */
const OBJECT_URL_LIFETIME_MS = 5_000;

/**
 * A file's bytes, saved by the browser under `name` (conversation-files KD-4): read by `readFileBytes` into a `Blob`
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
