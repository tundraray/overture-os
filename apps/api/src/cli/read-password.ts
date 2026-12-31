import { text } from 'node:stream/consumers';

/** All of standard input without its trailing line break: the password never comes from the arguments. */
export async function readPassword(): Promise<string> {
  return (await text(process.stdin)).replace(/\r?\n$/, '');
}
