import { STATUS_CODES } from 'node:http';
import { HttpException } from '@nestjs/common';

import {
  ASSESSED_TASKS_MIN,
  type AccessErrorCode,
  type ActionUnavailableError,
  type ActivityErrorCode,
  type AppsErrorCode,
  type DesktopErrorCode,
  type ForkRefusalReason,
  type GrantInvalidReason,
  type GrantTargetUnknownReason,
  type IdentityErrorCode,
  type IdentityValidationReason,
  type LibraryErrorCode,
  type LibraryRejectReason,
  type McpAppFailureReason,
  type McpAppRefusalReason,
  type ModelRefusedReason,
  type ProviderCheckFailure,
  type RecordNameTakenReason,
  type SchedulesErrorCode,
  type StartRefusedError,
  type ThreadsErrorCode,
  type TrackerErrorCode,
  type TrainerClosedReason,
  type TrainingErrorCode,
} from '@overture-os/contracts';

/** Every error code the API answers with a constant message: the union of the areas' codes of `contracts`. */
type ApiErrorCode =
  | AccessErrorCode
  | ActivityErrorCode
  | AppsErrorCode
  | DesktopErrorCode
  | IdentityErrorCode
  | LibraryErrorCode
  | SchedulesErrorCode
  | ThreadsErrorCode
  | TrackerErrorCode
  | TrainingErrorCode;

/**
 * HTTP status and constant message of each code — the one map of the API. A missing and another owner's object
 * answer with the same body, and no text of an original error reaches the client.
 */
const API_ERRORS: Record<
  ApiErrorCode,
  { readonly status: number; readonly message: string }
> = {
  // Common to several areas.
  VALIDATION_FAILED: { status: 400, message: 'Validation failed' },
  INVALID_CURSOR: { status: 400, message: 'Invalid cursor' },
  RECORD_NOT_FOUND: { status: 404, message: 'Record not found' },
  THREAD_NOT_FOUND: { status: 404, message: 'Thread not found' },

  // Access (design-access.md, Error handling).
  MODEL_NOT_FOUND: { status: 404, message: 'Model not found' },
  MODEL_ID_TAKEN: { status: 409, message: 'Model id is taken' },
  MODEL_PROVIDER_INVALID: {
    status: 422,
    message: 'The model provider does not take this model',
  },
  MODEL_DEFAULT_INVALID: {
    status: 422,
    message: 'The default model is not a catalogue model of its purpose',
  },
  GRANT_NOT_FOUND: { status: 404, message: 'Grant not found' },
  GRANT_EXISTS: { status: 409, message: 'The holder already has this grant' },
  GRANT_TARGET_UNKNOWN: { status: 422, message: 'Grant target is unknown' },
  GRANT_INVALID: { status: 422, message: 'Grant is invalid' },

  // Identity (design-identity.md, Error handling).
  AUTH_REQUIRED: { status: 401, message: 'Authentication required' },
  ACCOUNT_DISABLED: { status: 401, message: 'Account disabled' },
  ACCOUNT_CHANGED: { status: 409, message: 'Signed-in account changed' },
  INVALID_CREDENTIALS: { status: 401, message: 'Invalid login or password' },
  ADMIN_REQUIRED: { status: 403, message: 'Administrator right required' },
  ORIGIN_REJECTED: { status: 403, message: 'Origin rejected' },
  USER_NOT_FOUND: { status: 404, message: 'User not found' },
  ROLE_NOT_FOUND: { status: 404, message: 'Role not found' },
  PROVIDER_NOT_FOUND: { status: 404, message: 'Provider not found' },
  LOGIN_TAKEN: { status: 409, message: 'Login is taken' },
  EMAIL_TAKEN: { status: 409, message: 'Email is taken' },
  NOT_LOCAL_ACCOUNT: { status: 409, message: 'Not a local account' },
  ROLE_NAME_TAKEN: { status: 409, message: 'Role name is taken' },
  BUILTIN_ROLE: { status: 409, message: 'Built-in role cannot be changed' },
  PROVIDER_INCOMPLETE: {
    status: 409,
    message: 'Provider settings are incomplete',
  },
  PROVIDER_CHECK_FAILED: { status: 422, message: 'Provider check failed' },
  PUBLIC_URL_REQUIRED: {
    status: 409,
    message: 'Set the public address in the sign-in settings',
  },

  // Library (design-library.md, Error handling): one body for every 404, so an invisible record answers as a missing one.
  RECORD_READ_ONLY: { status: 403, message: 'Record is read-only' },
  RECORD_VERSION_CONFLICT: {
    status: 409,
    message: 'Record was changed after this edit started',
  },
  RECORD_NAME_TAKEN: { status: 409, message: 'Record name is taken' },
  RECORD_REJECTED: { status: 422, message: 'Record is rejected' },
  MEMORY_FORBIDDEN: { status: 403, message: 'Memory is not open to you' },

  // Open apps.
  APP_RECORD_NOT_FOUND: { status: 404, message: 'App record not found' },
  APP_FUNCTION_NOT_FOUND: { status: 404, message: 'App function not found' },
  APP_FUNCTION_FAILED: {
    status: 422,
    message: 'App function returned no value',
  },
  APP_CONSENT_REQUIRED: {
    status: 403,
    message: 'Consent to this version of the app is required',
  },
  ACTION_NOT_FOUND: { status: 404, message: 'Action not found' },
  PLUGIN_OFF: { status: 409, message: 'The plugin is off' },
  ACTION_UNAVAILABLE: { status: 409, message: 'The action is unavailable' },

  // Commands to the desktop app.
  DESKTOP_SESSION_REQUIRED: {
    status: 403,
    message: 'Only the desktop app may do this',
  },
  COMMAND_NOT_FOUND: { status: 404, message: 'Command not found' },
  TURN_NOT_ATTACHED: {
    status: 409,
    message: 'The turn is not attached to this desktop app',
  },
  TURN_CLOSED: { status: 410, message: 'The turn is closed' },

  // Schedules (design-schedules.md, «Error handling»).
  SCHEDULE_NOT_FOUND: { status: 404, message: 'Schedule not found' },
  SCHEDULE_NOT_RUNNABLE: { status: 409, message: 'Schedule cannot run now' },

  // Conversations (design-chat.md, NFR-06).
  AGENT_NOT_FOUND: { status: 404, message: 'Agent not found' },
  RUN_NOT_FOUND: { status: 404, message: 'Run not found' },
  DECISION_NOT_FOUND: { status: 404, message: 'Decision not found' },
  DOCUMENT_NOT_FOUND: { status: 404, message: 'Document not found' },
  DOCUMENT_VERSION_CONFLICT: {
    status: 409,
    message: 'Document changed since it was read',
  },
  DOCUMENT_READ_ONLY: { status: 409, message: 'Document is read-only' },
  PROPOSAL_NOT_FOUND: { status: 404, message: 'Proposal not found' },
  PROPOSAL_CHANGED: {
    status: 409,
    message: 'Proposal changed since it was read',
  },
  ITEM_FORBIDDEN: {
    status: 403,
    message: 'Your access does not allow this action',
  },
  COMMENT_NOT_FOUND: { status: 404, message: 'Comment not found' },
  COMMENT_CLOSED: {
    status: 409,
    message: 'The comment does not take this action now',
  },
  INVALID_ARGUMENTS: { status: 400, message: 'Invalid arguments' },
  NOT_FINISHED: { status: 409, message: 'Agent is not finished' },
  PARENT_FINISHED: { status: 409, message: 'Parent agent is finished' },
  START_REFUSED: { status: 409, message: 'Start refused' },
  FORK_REFUSED: { status: 409, message: 'Fork refused' },
  MODEL_REFUSED: { status: 409, message: 'Model refused' },
  RETRY_NOT_AVAILABLE: { status: 409, message: 'Retry not available' },
  COMPACT_NOT_AVAILABLE: { status: 409, message: 'Compact not available' },
  FILE_NOT_FOUND: { status: 404, message: 'File not found' },
  FILE_TOO_LARGE: { status: 413, message: 'File too large' },
  MESSAGE_NOT_FOUND: { status: 404, message: 'Message not found' },
  DELAYED_NOT_FOUND: { status: 404, message: 'Delayed message not found' },
  SEND_AT_PASSED: { status: 400, message: 'Send time has passed' },
  SECTION_NOT_FOUND: { status: 404, message: 'Section not found' },
  PROJECT_NOT_FOUND: { status: 404, message: 'Project not found' },
  ASSISTANT_CONVERSATION: {
    status: 409,
    message: 'The assistant conversation does not take this action',
  },
  EXPORT_TOO_LARGE: { status: 422, message: 'Export too large' },
  IMPORT_INVALID: { status: 400, message: 'Not an export file' },
  IMPORT_FILE_TOO_LARGE: {
    status: 413,
    message: 'File in the export file too large',
  },
  TITLE_NOT_GENERATED: { status: 502, message: 'Title not generated' },
  TITLE_SET_BY_HAND: { status: 409, message: 'Title set by hand' },
  MCP_APP_REFUSED: { status: 409, message: 'MCP App request refused' },
  MCP_APP_FAILED: { status: 502, message: 'MCP server did not answer' },

  // Tracker (task-tracker design-server.md, «Error handling»).
  TRACKER_TASK_NOT_FOUND: { status: 404, message: 'Task not found' },
  TRACKER_NO_CONVERSATION: {
    status: 409,
    message: 'The task has no live conversation',
  },
  TRACKER_NESTED_SUBTASK: {
    status: 409,
    message: 'A subtask cannot have subtasks',
  },

  // The assistant's activities.
  ACTIVITY_NOT_FOUND: { status: 404, message: 'Activity not found' },

  // Training (design-training.md).
  TRAINING_FORBIDDEN: {
    status: 403,
    message: 'Training this agent is not open to you',
  },
  SELF_LEARNING_OFF: { status: 409, message: 'Self-learning is off' },
  TRAINING_RUNNING: { status: 409, message: 'A training is running' },
  TRAINING_NO_PAST_TASKS: {
    status: 409,
    message: `At least ${ASSESSED_TASKS_MIN} finished past tasks are needed to compare`,
  },
  TRAINING_NOT_FOUND: { status: 404, message: 'Training not found' },
  TRAINING_NOT_ACTIVATABLE: {
    status: 409,
    message: 'The training has no version to activate',
  },
  TRAINING_BASE_CHANGED: {
    status: 409,
    message: 'The active version changed after the training started',
  },
  TRAINING_SKILL_UNAVAILABLE: {
    status: 409,
    message: 'A skill of the version cannot be activated',
  },
  TEST_RUN_RUNNING: { status: 409, message: 'A test run is running' },
  TRAINER_NOT_ACCEPTING: {
    status: 409,
    message: 'The trainer takes no message now',
  },
};

/**
 * The one builder of an API error answer, body `ApiErrorSchema`: `{ statusCode, error, errorCode,
 * message }`, plus the machine `reason` when the caller names one.
 */
export function apiError(
  status: number,
  errorCode: string,
  message: string | string[],
  reason?: string,
): HttpException {
  const body = {
    statusCode: status,
    error: STATUS_CODES[status],
    errorCode,
    message,
  };
  return new HttpException(
    reason === undefined ? body : { ...body, reason },
    status,
  );
}

/** The machine `reason` of each code that names one; any other code takes none. */
interface ApiErrorReasons {
  VALIDATION_FAILED: IdentityValidationReason;
  GRANT_INVALID: GrantInvalidReason;
  GRANT_TARGET_UNKNOWN: GrantTargetUnknownReason;
  PROVIDER_CHECK_FAILED: ProviderCheckFailure;
  RECORD_NAME_TAKEN: RecordNameTakenReason;
  RECORD_REJECTED: LibraryRejectReason;
  FORK_REFUSED: ForkRefusalReason;
  MODEL_REFUSED: ModelRefusedReason;
  MCP_APP_REFUSED: McpAppRefusalReason;
  ACTION_UNAVAILABLE: ActionUnavailableError['reason'];
  MCP_APP_FAILED: McpAppFailureReason;
  START_REFUSED: StartRefusedError['reason'];
  TRAINER_NOT_ACCEPTING: TrainerClosedReason;
}

type ReasonOf<C extends ApiErrorCode> = C extends keyof ApiErrorReasons
  ? ApiErrorReasons[C]
  : never;

/** The answer of one code of {@link API_ERRORS}, with the machine `reason` where the code names one. */
export function httpError<C extends ApiErrorCode>(
  code: C,
  reason?: ReasonOf<C>,
): HttpException {
  const { status, message } = API_ERRORS[code];
  return apiError(status, code, message, reason);
}

/** The answer of a code with more fields in its body than `ApiErrorSchema` (`limitMb`, `model`, …). */
export function httpErrorWith<F extends object>(
  code: ApiErrorCode,
  fields: F,
): HttpException {
  const { status, message } = API_ERRORS[code];
  return new HttpException(
    {
      statusCode: status,
      error: STATUS_CODES[status],
      errorCode: code,
      message,
      ...fields,
    },
    status,
  );
}

/** The machine code of a refusal: an API answer's `errorCode`, else the error's name. */
export function errorCodeOf(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'object' && 'errorCode' in body)
      return String(body.errorCode);
  }
  return error instanceof Error ? error.name : 'unknown';
}
