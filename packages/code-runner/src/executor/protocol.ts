// The bridge between the API process and the executor process: messages, frames and limits.
// One module for both sides. The executor process may read only its own directory and QuickJS,
// so this module imports nothing but `node:` built-ins (any other import ends in ERR_ACCESS_DENIED).
//
// Process arguments: after the entry, the executor gets the QuickJS package roots it imports by
// absolute path — `process.argv[2]` is `quickjs-emscripten-core`, `process.argv[3]` is the variant
// `@jitl/quickjs-wasmfile-release-sync`.
import { Buffer } from 'node:buffer';

const KIB = 1024;

const FRAME_RESULT_MARGIN_BYTES = 64 * KIB;
/** Script output kept for one run; the last `output` frame carries `OUTPUT_TRUNCATED_MARK`. */
const OUTPUT_MAX_BYTES = 16 * KIB;
const OUTPUT_TRUNCATED_MARK = '[output truncated]';

const HEADER_BYTES = 4;

/** The byte budgets the API process holds the executor's protocol to in one run; the caller sets them per run. */
export interface RunBudgets {
  /** A frame body from the executor: at most this, or what the largest result takes (`frameLimitOf`) when that is larger. */
  frameMaxBytes: number;
  /** All frames from the executor in one run, headers included. */
  runFramesMaxBytes: number;
  /** Arguments of one `call`, as JSON. */
  callArgsMaxBytes: number;
  /** Arguments of all `call`s of one run, as JSON. */
  runArgsMaxBytes: number;
  /** Data the API process hands to the script in one run (reply frames); more ends the run with `memory`. */
  runDataMaxBytes: number;
}

/** The limits of one run: the script's time, memory and result, and the protocol's byte budgets. */
export interface RunLimits extends RunBudgets {
  timeoutMs: number;
  memoryMb: number;
  /** The script's result as JSON text. */
  resultMaxBytes: number;
}

/** Why a run failed. */
export type FailReason =
  | 'syntax'
  | 'exception'
  | 'timeout'
  | 'memory'
  | 'result_too_large'
  | 'result_not_json'
  | 'call_limit'
  | 'protocol'
  | 'crashed'
  /** The API process failed to answer a request of the script (e.g. its audit write); the executor is fine. */
  | 'handler_failed'
  | 'busy'
  | 'aborted';

/** The reasons the executor itself may report in an `error` frame; the rest belong to the API process. */
export const EXECUTOR_FAIL_REASONS = [
  'syntax',
  'exception',
  'timeout',
  'memory',
  'result_too_large',
  'result_not_json',
] as const satisfies readonly FailReason[];
export type ExecutorFailReason = (typeof EXECUTOR_FAIL_REASONS)[number];

/** What a rejected `callTool` / `searchTools` / `readResult` promise carries into the script. */
export interface ScriptError {
  outcome: string;
  reason: string | null;
  text: string;
}

// --- API process → executor ---

export interface StartMessage {
  op: 'start';
  script: string;
  input: unknown;
  limits: RunLimits;
}

export type ReplyMessage =
  | { op: 'reply'; id: number; ok: true; value: unknown }
  | { op: 'reply'; id: number; ok: false; error: ScriptError };

export type HostMessage = StartMessage | ReplyMessage;

// --- executor → API process ---

export interface CallMessage {
  op: 'call';
  id: number;
  name: string;
  args: unknown;
}

export interface ReadMessage {
  op: 'read';
  id: number;
  resultId: string;
}

export interface SearchMessage {
  op: 'search';
  id: number;
  query: string;
}

export interface OutputMessage {
  op: 'output';
  line: string;
}

/** `value` is the result as JSON text; `null` when the script returned nothing. */
export interface DoneMessage {
  op: 'done';
  value: string | null;
}

/** `text` is the script's own message (`syntax`, `exception`); `null` for every other reason. */
export interface ErrorMessage {
  op: 'error';
  reason: ExecutorFailReason;
  text: string | null;
  line: number | null;
}

export type ExecutorMessage =
  | CallMessage
  | ReadMessage
  | SearchMessage
  | OutputMessage
  | DoneMessage
  | ErrorMessage;

export type ProtocolViolation =
  | 'frame_too_large'
  | 'run_frames_too_large'
  | 'invalid_json'
  | 'invalid_message'
  | 'unknown_operation'
  | 'call_args_too_large'
  | 'run_args_too_large'
  | 'result_too_large';

/**
 * Passes script output lines on to `onLine` up to `OUTPUT_MAX_BYTES` (a newline per line), then the
 * truncation mark once and nothing after it. Room for the mark is always kept, so the output with the
 * mark never exceeds the limit, and output already cut by this rule passes through it unchanged:
 * the executor and the API process apply the same limiter without cutting or marking twice.
 */
export function createOutputLimit(onLine: (line: string) => void): {
  add(line: string): void;
} {
  const markBytes = Buffer.byteLength(OUTPUT_TRUNCATED_MARK, 'utf8') + 1;
  let bytes = 0;
  let truncated = false;
  return {
    add(line) {
      if (truncated) return;

      const lineBytes = Buffer.byteLength(line, 'utf8') + 1;
      if (bytes + lineBytes + markBytes > OUTPUT_MAX_BYTES) {
        truncated = true;
        onLine(OUTPUT_TRUNCATED_MARK);
        return;
      }

      bytes += lineBytes;
      onLine(line);
    },
  };
}

/**
 * The largest frame body the API process accepts from the executor in a run with these limits. The result travels as
 * JSON text inside the frame's JSON: its quotes and backslashes are escaped again, so it takes up to twice its size.
 */
export function frameLimitOf(limits: RunLimits): number {
  return Math.max(
    limits.frameMaxBytes,
    2 * limits.resultMaxBytes + FRAME_RESULT_MARGIN_BYTES,
  );
}

/** Four bytes of body length (big-endian), then the JSON body. */
export function encodeFrame(message: HostMessage | ExecutorMessage): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

export interface FrameDecoderLimits {
  frameMaxBytes: number;
  totalMaxBytes: number;
}

export interface DecodedFrames {
  frames: unknown[];
  violation?: ProtocolViolation;
}

export interface FrameDecoder {
  /** Takes the next chunk of the stream; after a violation the stream is broken and the caller stops reading. */
  push(chunk: Buffer): DecodedFrames;
}

/**
 * Reads frames from a byte stream; each length is checked against the limits before its body is awaited. The chunks
 * of a frame are joined once, when all of it has arrived.
 */
export function createFrameDecoder(limits: FrameDecoderLimits): FrameDecoder {
  let chunks: Buffer[] = [];
  let buffered = 0;
  let total = 0;
  /** The body length of the frame being read; `null` while its header is awaited. */
  let bodyBytes: number | null = null;

  /** Takes the first `count` bytes; the caller has checked that they arrived. */
  const take = (count: number): Buffer => {
    const [first] = chunks;

    const joined =
      first !== undefined && chunks.length === 1
        ? first
        : Buffer.concat(chunks);

    const rest = joined.subarray(count);
    chunks = rest.length === 0 ? [] : [rest];
    buffered = rest.length;
    return joined.subarray(0, count);
  };

  return {
    push(chunk) {
      chunks.push(chunk);
      buffered += chunk.length;
      const frames: unknown[] = [];

      while (buffered >= (bodyBytes ?? HEADER_BYTES)) {
        if (bodyBytes === null) {
          const length = take(HEADER_BYTES).readUInt32BE(0);
          if (length > limits.frameMaxBytes) {
            return { frames, violation: 'frame_too_large' };
          }

          total += HEADER_BYTES + length;

          if (total > limits.totalMaxBytes) {
            return { frames, violation: 'run_frames_too_large' };
          }

          bodyBytes = length;
          continue;
        }

        const body = take(bodyBytes).toString('utf8');
        bodyBytes = null;

        try {
          frames.push(JSON.parse(body));
        } catch {
          return { frames, violation: 'invalid_json' };
        }
      }

      return { frames };
    },
  };
}

/** Checks a decoded frame from the executor by hand: the executor is not trusted. */
export function parseExecutorMessage(
  value: unknown,
): { message: ExecutorMessage } | { violation: ProtocolViolation } {
  if (!isRecord(value) || typeof value.op !== 'string') {
    return { violation: 'invalid_message' };
  }

  const message = shapeOf(value);
  if (message === 'unknown') return { violation: 'unknown_operation' };

  return message === null ? { violation: 'invalid_message' } : { message };
}

function shapeOf(
  value: Record<string, unknown>,
): ExecutorMessage | null | 'unknown' {
  switch (value.op) {
    case 'call':
      return isRequestId(value.id) &&
        typeof value.name === 'string' &&
        'args' in value
        ? { op: 'call', id: value.id, name: value.name, args: value.args }
        : null;
    case 'read':
      return isRequestId(value.id) && typeof value.resultId === 'string'
        ? { op: 'read', id: value.id, resultId: value.resultId }
        : null;
    case 'search':
      return isRequestId(value.id) && typeof value.query === 'string'
        ? { op: 'search', id: value.id, query: value.query }
        : null;
    case 'output':
      return typeof value.line === 'string'
        ? { op: 'output', line: value.line }
        : null;
    case 'done':
      return value.value === null || typeof value.value === 'string'
        ? { op: 'done', value: value.value }
        : null;
    case 'error':
      return isExecutorFailReason(value.reason) &&
        (value.text === null || typeof value.text === 'string') &&
        (value.line === null || isLineNumber(value.line))
        ? {
            op: 'error',
            reason: value.reason,
            text: value.text,
            line: value.line,
          }
        : null;
    default:
      return 'unknown';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRequestId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function isLineNumber(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function isExecutorFailReason(value: unknown): value is ExecutorFailReason {
  return (EXECUTOR_FAIL_REASONS as readonly unknown[]).includes(value);
}
