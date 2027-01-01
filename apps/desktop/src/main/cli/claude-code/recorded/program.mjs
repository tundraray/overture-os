import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

/**
 * Stands in for Claude Code: answers the handshake and prints a recorded stream. A stream without a report is one of a
 * program that was killed. Like the program, it drops a message with an id its session has seen, and names the others by
 * the ids they came with.
 */
const SEEN = ['1', '2'];
let lines = readFileSync(process.argv[2], 'utf8').trim().split('\n');
const records = lines.map((line) => JSON.parse(line));

const queued = records
  .filter(({ state }) => state === 'queued')
  .map(({ command_uuid }) => command_uuid);

const isReport = ({ type }) => type === 'result';

const print = (from, to) =>
  process.stdout.write(
    lines
      .slice(from, to)
      .map((line) => `${line}\n`)
      .join(''),
  );

let taken = 0;

createInterface({ input: process.stdin }).on('line', (line) => {
  const { type, request_id, uuid } = JSON.parse(line);
  if (type === 'control_request') {
    const response = {
      subtype: 'success',
      request_id,
      response: { settings_applied: true },
    };

    console.log(JSON.stringify({ type: 'control_response', response }));
  }
  if (type !== 'user' || SEEN.includes(uuid)) return;

  lines = lines.map((record) => record.replaceAll(queued[taken], uuid));
  taken += 1;
  const report = records.findIndex(isReport);
  const end = report === -1 ? lines.length : report;
  if (taken === 1) print(0, end);
  // A second message comes before the program has reported the first answer.
  if (taken === queued.length) print(end);
  if (report !== -1) return;

  console.error('Out of memory');
  process.exitCode = 1;
  process.stdin.destroy();
});
