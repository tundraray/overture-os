import { readFile } from 'node:fs/promises';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import type { CliMessage } from '../adapter';

type Content = SDKUserMessage['message']['content'];
type Block = Exclude<Content, string>[number];

const PICTURES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
] as const;

async function blockOf({
  mediaType,
  path,
}: CliMessage['files'][number]): Promise<Block | undefined> {
  const read = () => readFile(path, 'base64');
  if (mediaType === 'application/pdf') {
    return {
      type: 'document',
      source: { type: 'base64', media_type: mediaType, data: await read() },
    };
  }

  const picture = PICTURES.find((type) => type === mediaType);
  return picture
    ? {
        type: 'image',
        source: { type: 'base64', media_type: picture, data: await read() },
      }
    : undefined;
}

/** What the program takes itself goes in the message, any other file by its path. */
export async function contentOf({ text, files }: CliMessage): Promise<Content> {
  const blocks: Block[] = [];
  const paths: string[] = [];

  for (const file of files) {
    const block = await blockOf(file);
    if (block) blocks.push(block);
    else paths.push(`@"${file.path}"`);
  }

  const whole = [text, paths.join('\n')].filter(Boolean).join('\n\n');
  // A command of the program itself is recognised only in a plain text.
  if (blocks.length === 0) return whole;

  return whole === '' ? blocks : [...blocks, { type: 'text', text: whole }];
}
