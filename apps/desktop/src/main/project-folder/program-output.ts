import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { systemProgram } from './process';

const OUTPUT_LIMIT_BYTES = 512 * 1024;
const LINE_END = 0x0a;
const LAST_LINES = 10;
const LAST_LENGTH = 2000;

/** Keeps the last 512 KB of what a program prints: the server refuses a larger result, and its exit code with it. */
export function outputTail() {
  const chunks: Buffer[] = [];
  let size = 0;

  const read = (): Buffer =>
    Buffer.concat(chunks).subarray(-OUTPUT_LIMIT_BYTES);

  return {
    add: (chunk: Buffer): void => {
      chunks.push(chunk);
      size += chunk.length;

      while (size - (chunks[0]?.length ?? 0) >= OUTPUT_LIMIT_BYTES) {
        size -= chunks.shift()?.length ?? 0;
      }
    },
    read,
    /** The last lines, for the message about a program that has failed. */
    lastWords: (): string =>
      read()
        .toString()
        .trim()
        .split(/\r?\n/)
        .slice(-LAST_LINES)
        .join('\n')
        .slice(-LAST_LENGTH),
  };
}

/** The code page of the Windows console. */
async function consoleCodePage(): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined;

  const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage';

  const { stdout } = await promisify(execFile)(
    systemProgram('reg.exe'),
    ['query', key, '/v', 'OEMCP'],
    { windowsHide: true },
  );

  return /REG_SZ\s+(\d+)/.exec(stdout)?.[1];
}

function codePageDecoder(codePage: string | undefined): TextDecoder {
  try {
    return new TextDecoder(`cp${codePage}`);
  } catch {
    // No table for this page: its letters become replacement marks, the rest of the line is read.
    return new TextDecoder();
  }
}

function* linesOf(bytes: Buffer): Generator<Buffer> {
  for (let start = 0; start < bytes.length;) {
    const end = bytes.indexOf(LINE_END, start);
    const next = end === -1 ? bytes.length : end + 1;
    yield bytes.subarray(start, next);
    start = next;
  }
}

/**
 * The text of a program's output. Programs of one command may print in different encodings, so each line is read alone.
 * Zero characters, which the server takes in no text, are left out.
 */
export async function readOutput(
  bytes: Buffer,
  codePage: () => Promise<string | undefined> = consoleCodePage,
): Promise<string> {
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  let fallback: TextDecoder | undefined;
  let text = '';

  for (const line of linesOf(bytes)) {
    try {
      text += utf8.decode(line);
    } catch {
      fallback ??= codePageDecoder(await codePage());
      text += fallback.decode(line);
    }
  }

  return text.replaceAll('\0', '');
}
